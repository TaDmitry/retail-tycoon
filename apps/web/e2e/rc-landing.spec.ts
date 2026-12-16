import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { expect, type Locator, type Page, test } from '@playwright/test';

type ReadKind = 'viewer' | 'save';
type Phase = 'guest' | 'empty' | 'saved';
type Locale = 'en' | 'ru';

const labels = {
	en: {
		wait: 'Please wait',
		play: 'Play',
		retry: 'Try again',
		saved: 'Continue game',
		fresh: 'Start a new game',
		lang: 'English',
		guestOption: 'Play without an account',
		viewer: 'Checking your account…',
		save: 'Checking for a saved game…',
	},
	ru: {
		wait: 'Подождите',
		play: 'Играть',
		retry: 'Повторить',
		saved: 'Продолжить игру',
		fresh: 'Начать новую игру',
		lang: 'Русский',
		guestOption: 'Играть без аккаунта',
		viewer: 'Проверяем ваш аккаунт…',
		save: 'Проверяем наличие сохранения…',
	},
} as const;

type Bounds = [number, number, number, number];
const primary = (page: Page, name: string) =>
	page.getByRole('main').getByRole('button', { name, exact: true });
async function bounds(locator: Locator): Promise<Bounds> {
	const box = await locator.boundingBox();
	assert(box);
	return [box.x, box.y, box.width, box.height];
}
function steady(a: Bounds, b: Bounds) {
	expect
		.soft(Math.max(...a.map((value, i) => Math.abs(value - (b[i] ?? 0)))))
		.toBeLessThanOrEqual(1);
}
function held() {
	return {
		seen: Promise.withResolvers<undefined>(),
		reply: Promise.withResolvers<'continue' | 'fail'>(),
	};
}

async function readPhases(page: Page) {
	const calls: { kind: ReadKind; method: string }[] = [];
	let current = { viewer: held(), save: held() };
	const handlers = () => current;
	await page.route(
		(url) => url.pathname === '/api/auth/session' || url.pathname === '/api/v1/game',
		async (route) => {
			const path = new URL(route.request().url()).pathname;
			const kind = path.endsWith('/session') ? 'viewer' : 'save';
			const method = route.request().method();
			calls.push({ kind, method });
			if (method !== 'GET') {
				await route.continue();
				return;
			}
			const gate = handlers()[kind];
			gate.seen.resolve(undefined);
			if ((await gate.reply.promise) === 'fail') {
				await route.fulfill({ status: 503, json: { code: 'INFRASTRUCTURE_UNAVAILABLE' } });
				return;
			}
			await route.continue();
		}
	);
	return {
		calls,
		fresh() {
			current.viewer.reply.resolve('continue');
			current.save.reply.resolve('continue');
			current = { viewer: held(), save: held() };
			return current;
		},
	};
}

async function inspect(
	page: Page,
	locale: Locale,
	phase: Phase,
	gates: ReturnType<Awaited<ReturnType<typeof readPhases>>['fresh']>
) {
	const l = labels[locale];
	try {
		await gates.viewer.seen.promise;
		const waiting = primary(page, l.wait);
		await expect(page.getByRole('main').getByRole('status')).toContainText(l.viewer);
		await expect(waiting).toBeDisabled();
		await expect(primary(page, l.saved)).toHaveCount(0);
		await expect(primary(page, l.fresh)).toHaveCount(0);
		await expect.soft(primary(page, l.guestOption)).toHaveCount(0);
		const atViewer = await bounds(waiting);
		gates.viewer.reply.resolve('continue');
		if (phase !== 'guest') {
			await gates.save.seen.promise;
			await expect(page.getByRole('main').getByRole('status')).toContainText(l.save);
			await expect(waiting).toBeDisabled();
			await expect(primary(page, l.saved)).toHaveCount(0);
			await expect(primary(page, l.fresh)).toHaveCount(0);
			steady(atViewer, await bounds(waiting));
		}
		gates.save.reply.resolve('continue');
		const ready = primary(page, phase === 'saved' ? l.saved : l.play);
		await expect(ready).toBeEnabled();
		if (phase === 'saved') await expect(primary(page, l.fresh)).toBeVisible();
		else await expect(primary(page, l.fresh)).toHaveCount(0);
		const atReady = await bounds(ready);
		steady(atViewer, atReady);
		return atReady;
	} finally {
		gates.viewer.reply.resolve('continue');
		gates.save.reply.resolve('continue');
	}
}

test('keeps the anonymous Play action stable through verification and EN/RU switching', async ({
	page,
}) => {
	const process = await readPhases(page);
	let gates = process.fresh();
	await page.goto('/en');
	const initial = await inspect(page, 'en', 'guest', gates);
	gates = process.fresh();
	await page.getByRole('link', { name: labels.ru.lang, exact: true }).press('Enter');
	const translated = await inspect(page, 'ru', 'guest', gates);
	steady(initial, translated);
	gates = process.fresh();
	await page.getByRole('link', { name: labels.en.lang, exact: true }).press('Enter');
	steady(initial, await inspect(page, 'en', 'guest', gates));
	expect(process.calls).toEqual(
		Array.from({ length: 3 }, () => ({ kind: 'viewer', method: 'GET' }))
	);

	gates = process.fresh();
	await page.reload();
	await gates.viewer.seen.promise;
	gates.viewer.reply.resolve('fail');
	await expect(primary(page, labels.en.retry)).toBeEnabled();
	await expect(primary(page, labels.en.guestOption)).toBeVisible();
	await expect(primary(page, labels.en.play)).toHaveCount(0);
	expect(process.calls.at(-1)).toEqual({ kind: 'viewer', method: 'GET' });
});

test('never offers account create or continue until the real session and save checks settle', async ({
	page,
	baseURL,
}) => {
	assert(baseURL);
	const headers = { origin: baseURL };
	const response = await page.request.post('/api/auth/register', {
		headers,
		data: { email: randomUUID() + '@example.test', password: 'isolated-landing-ui-test-password' },
	});
	expect(response.status()).toBe(201);

	const process = await readPhases(page);
	let gates = process.fresh();
	await page.goto('/en');
	const empty = await inspect(page, 'en', 'empty', gates);
	gates = process.fresh();
	await page.getByRole('link', { name: labels.ru.lang, exact: true }).press('Enter');
	steady(empty, await inspect(page, 'ru', 'empty', gates));

	const created = await page.request.post('/api/v1/game', { headers, data: { kind: 'start' } });
	expect(created.status()).toBe(201);
	gates = process.fresh();
	await page.getByRole('link', { name: labels.en.lang, exact: true }).press('Enter');
	steady(empty, await inspect(page, 'en', 'saved', gates));
	gates = process.fresh();
	await page.getByRole('link', { name: labels.ru.lang, exact: true }).press('Enter');
	steady(empty, await inspect(page, 'ru', 'saved', gates));
	expect(process.calls).toEqual(
		Array.from({ length: 4 }, () => [
			{ kind: 'viewer', method: 'GET' },
			{ kind: 'save', method: 'GET' },
		]).flat()
	);
});

test('restores the landing lifecycle without replaying a start or following an obsolete Continue', async ({
	page,
	baseURL,
}, testInfo) => {
	assert(baseURL);
	const headers = { origin: baseURL };
	const registered = await page.request.post('/api/auth/register', {
		headers,
		data: { email: randomUUID() + '@example.test', password: 'isolated-landing-restore-password' },
	});
	expect(registered.status()).toBe(201);
	await page.addInitScript(() => {
		window.addEventListener('pageshow', (event) => {
			sessionStorage.setItem('rc-qa-pageshow', String(event.persisted));
		});
	});
	await page.goto('/en');
	const play = primary(page, 'Play');
	await expect(play).toBeEnabled();
	const gamePath = '/api/v1/game';
	const start = page.waitForResponse(
		(response) =>
			new URL(response.url()).pathname === gamePath && response.request().method() === 'POST'
	);
	await play.press('Enter');
	expect((await start).status()).toBe(201);
	await expect(page.getByText('Account game', { exact: true })).toBeVisible();
	const initial = await page.request.get(gamePath);
	expect(initial.status()).toBe(200);
	const stored = await initial.text();

	await page.goBack();
	await expect(page).toHaveURL(/\/en$/u);
	const continueGame = primary(page, 'Continue game');
	await expect(continueGame).toBeEnabled();
	await testInfo.attach('native-pageshow-persisted', {
		body: (await page.evaluate(() => sessionStorage.getItem('rc-qa-pageshow'))) ?? 'not observed',
		contentType: 'text/plain',
	});

	const heldRead = Promise.withResolvers<undefined>();
	const release = Promise.withResolvers<undefined>();
	const finished = Promise.withResolvers<undefined>();
	const methods: string[] = [];
	let holdNext = true;
	await page.route(
		(url) => url.pathname === gamePath,
		async (route) => {
			const request = route.request();
			methods.push(request.method());
			if (holdNext && request.method() === 'GET') {
				holdNext = false;
				const reply = await route.fetch();
				heldRead.resolve(undefined);
				await release.promise;
				try {
					await route.fulfill({ response: reply });
				} catch {
					// Cancelling the obsolete request is also a valid lifecycle outcome.
				} finally {
					finished.resolve(undefined);
				}
			} else await route.continue();
		}
	);
	try {
		await continueGame.press('Enter');
		await heldRead.promise;
		await expect(primary(page, 'Please wait')).toBeDisabled();
		// Explicit protocol event makes this path deterministic even when automation
		// disables native back-forward freezing; the application reads are real.
		await page.evaluate(() =>
			window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
		);
		await expect(continueGame).toBeEnabled();
		release.resolve(undefined);
		await finished.promise;
		await expect(continueGame).toBeEnabled();
		await expect(page).toHaveURL(/\/en$/u);
		expect(methods.every((method) => method === 'GET')).toBe(true);
		await continueGame.press('Enter');
		await expect(page).toHaveURL(/\?game=account$/u);
		await expect(page.getByText('Account game', { exact: true })).toBeVisible();
		expect(await (await page.request.get(gamePath)).text()).toBe(stored);
		expect(methods.every((method) => method === 'GET')).toBe(true);
	} finally {
		release.resolve(undefined);
	}
});
