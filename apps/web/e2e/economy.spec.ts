import { randomUUID } from 'node:crypto';

import { expect, type Page, test } from '@playwright/test';
import { decodeGuest, execute, type Game } from '@retail-tycoon/game-core';

function button(page: Page, name: string) {
	return page.getByRole('button', { name, exact: true });
}
async function fits(page: Page) {
	expect(
		await page.evaluate(
			() =>
				document.documentElement.scrollWidth <= document.documentElement.clientWidth &&
				[...document.querySelectorAll('[role=dialog]')].every(
					(element) => element.scrollWidth <= element.clientWidth
				)
		)
	).toBe(true);
}
async function openGame(page: Page, guest: boolean) {
	const email = randomUUID() + '@example.test';
	const raw = () => page.evaluate(() => sessionStorage.getItem('retail.guest'));
	async function snapshot(): Promise<Game> {
		if (!guest)
			return ((await (await page.request.get('/api/v1/game')).json()) as { game: Game }).game;
		const data = decodeGuest(JSON.parse((await raw()) ?? 'null'));
		if (!data) throw Error('Invalid save');
		return data.game;
	}
	await page.goto('/en');
	const dialog = page.getByRole('dialog');
	if (guest) {
		await button(page, 'Play').click();
		await button(page, 'Play without an account').click();
	} else {
		await button(page, 'Register').click();
		await dialog.getByRole('textbox', { name: 'Email' }).fill(email);
		await dialog.getByLabel(/^Password\*?$/u).fill('a-sufficiently-long-test-password');
		await dialog.getByRole('button', { name: 'Register' }).click();
		await button(page, 'Play').click();
	}

	return { raw, snapshot, dialog, email };
}
async function failOnce(page: Page, guest: boolean) {
	if (guest) {
		await page.evaluate(() => {
			const original = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem');
			if (!original) throw Error('No storage');
			Storage.prototype.setItem = () => {
				Object.defineProperty(Storage.prototype, 'setItem', original);
				throw new DOMException('Full', 'QuotaExceededError');
			};
		});
	} else {
		await page.route(
			'**/api/v1/game',
			async (route) => {
				const response = await route.fetch();
				expect(response.status()).toBe(201);
				await route.abort();
			},
			{ times: 1 }
		);
	}
}
function next(game: Game) {
	const result = execute(game, {
		kind: 'advance',
		gameId: game.id,
		commandId: randomUUID(),
		revision: game.revision,
		outletId: 1,
		day: game.day,
	});
	if ('error' in result) throw Error(result.error);
	return result.game;
}
async function checkInterruptedDay(page: Page, guest: boolean, raw: () => Promise<string | null>) {
	const before = await raw();
	await failOnce(page, guest);
	await button(page, 'Next day').press('Enter');
	await expect(page.getByRole('main').getByRole('alert')).toContainText(
		guest ? 'Not enough tab storage' : 'No confirmation'
	);
	expect(await raw()).toBe(before);
	if (guest) await button(page, 'Next day').press('Enter');
	else await page.reload();
}
for (const mode of ['guest', 'account'] as const) {
	test(mode + ' completes two trading days and recovers interrupted saves', async ({ page }) => {
		const guest = mode === 'guest';
		const traffic: string[] = [];
		page.on('request', (request) => {
			if (request.url().includes('/api/v1/game')) traffic.push(request.method());
		});
		const { raw, snapshot, dialog } = await openGame(page, guest);
		await button(page, 'Purchases').press('Enter');
		const bread = page.getByRole('textbox', { name: 'Quantity · Bread' });
		await bread.fill('501');
		await expect(page.getByText(/Not enough space/u)).toBeVisible();
		await expect(button(page, 'Review order')).toBeDisabled();
		await bread.fill('100');
		await page.getByRole('textbox', { name: 'Quantity · Milk' }).fill('50');
		await fits(page);
		await button(page, 'Review order').press('Enter');
		await expect(dialog).toBeFocused();
		await expect(dialog).toContainText('$160.00');
		await page.mouse.click(2, 2);
		await expect(dialog).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(button(page, 'Review order')).toBeFocused();
		await expect(bread).toHaveValue('100');
		await button(page, 'Review order').click();
		await expect(dialog).toBeFocused();
		await fits(page);
		const before = await raw();
		await failOnce(page, guest);
		await button(page, 'Confirm purchase').click();
		await expect(dialog.getByRole('alert')).toContainText(
			guest ? 'Not enough tab storage' : 'No confirmation'
		);
		expect(await raw()).toBe(before);
		await button(page, 'Confirm purchase').click();
		await expect(page.getByText('Order received. Inventory updated.')).toBeVisible();
		expect((await snapshot()).revision).toBe(2);
		await button(page, 'Inventory').click();
		await expect(page.getByText('$9,840.00')).toBeVisible();
		await expect(page.getByText(/Capacity used 150/u)).toBeVisible();
		await button(page, 'Edit price · Bread').press('Enter');
		await expect(dialog).toBeFocused();
		await page.keyboard.press('Tab');
		const price = dialog.getByRole('textbox');
		await expect(price).toBeFocused();
		await expect(dialog).toContainText('25%');
		await expect(dialog).toContainText('20%');
		await price.fill('0.90');
		await expect(dialog.getByRole('alert')).toContainText('Below cost');
		await fits(page);
		await price.fill('1,10');
		await price.press('Enter');
		await expect(page.getByText('Price saved.')).toBeVisible();
		await page.reload();
		await expect(page.getByText('$9,840.00')).toBeVisible();
		const ready = await snapshot();
		expect(ready.revision).toBe(3);
		expect(ready.outlets[0].stock[0]).toMatchObject({
			quantity: 100,
			totalCostCents: 10000,
			retailCents: 110,
		});
		expect(ready.outlets[0].stock[2]).toMatchObject({ quantity: 50, totalCostCents: 6000 });
		const first = next(ready);
		await checkInterruptedDay(page, guest, raw);
		await expect(page.getByText('Day 2 of 365')).toBeVisible();
		await button(page, 'Daily reports').click();
		await expect(page.getByRole('heading', { name: 'Day report 1' })).toBeVisible();
		await expect(page.getByText('Gross profit')).toBeVisible();
		await expect(page.getByText('Unmet demand')).toBeVisible();
		expect(await snapshot()).toEqual(first);
		await fits(page);
		await page.reload();
		await expect(page.getByText('Day 2 of 365')).toBeVisible();
		await expect(page.getByText('Last day · 1')).toBeVisible();
		expect(await snapshot()).toEqual(first);
		await page.getByRole('link', { name: 'Русский' }).click();
		await expect(page.getByText('День 2 из 365')).toBeVisible();
		await fits(page);
		await button(page, 'Следующий день').press('Enter');
		await expect(page.getByRole('heading', { name: 'Отчёт за день 2' })).toBeVisible();
		await expect(page.getByText('День 3 из 365')).toBeVisible();
		const second = next(first);
		expect(await snapshot()).toEqual(second);
		await page.getByRole('combobox', { name: 'Журнал дней' }).selectOption('1');
		await expect(page.getByRole('heading', { name: 'Отчёт за день 1' })).toBeVisible();
		await fits(page);
		await button(page, 'Закупки').click();
		await expect(page.getByRole('textbox', { name: 'Количество · Хлеб' })).toBeVisible();
		await fits(page);
		expect(guest ? traffic : await raw()).toEqual(guest ? [] : null);
	});
}

test('two account tabs cannot close the same day twice', async ({ page, context }) => {
	const { snapshot, email } = await openGame(page, false);
	await expect(button(page, 'Next day')).toBeVisible();
	const second = await context.newPage();
	await second.goto(page.url());
	await expect(button(second, 'Next day')).toBeVisible();
	const initial = await snapshot();
	const responses = await Promise.all(
		[page, second].map(async (tab) => {
			const response = tab.waitForResponse(
				(r) => r.url().endsWith('/api/v1/game') && r.request().method() === 'POST'
			);
			await button(tab, 'Next day').click();
			return (await response).status();
		})
	);
	expect(responses.slice().sort()).toEqual([201, 412]);
	const stale = [page, second].at(responses.indexOf(412)) ?? page;
	await expect(stale.getByRole('main').getByRole('alert')).toContainText('The save changed');
	await button(stale, 'Reload game').click();
	await expect(stale.getByText('Day 2 of 365')).toBeVisible();
	expect(await snapshot()).toEqual(next(initial));
	await stale.getByRole('link', { name: 'Back to home' }).click();
	await stale.getByText('Account', { exact: true }).click();
	await button(stale, 'Sign out').click();
	await button(stale, 'Sign in').click();
	const dialog = stale.getByRole('dialog');
	await dialog.getByRole('textbox', { name: 'Email' }).fill(email);
	await dialog.getByLabel(/^Password\*?$/u).fill('a-sufficiently-long-test-password');
	await dialog.getByRole('button', { name: 'Sign in' }).click();
	await button(stale, 'Continue game').click();
	await expect(stale.getByText('Last day · 1')).toBeVisible();
	expect(await snapshot()).toEqual(next(initial));
});
