import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

import { expect, test } from '@playwright/test';
import { createGame, decodeGuest, encodeGuest } from '@retail-tycoon/game-core';

import { play } from '../scripts/measure-rc-balance';

test('a real full tab refuses to overwrite its guest save and resumes after freeing space', async ({
	page,
}) => {
	const seed = '00000000-0000-4000-8000-000000000001';
	const raw = encodeGuest(createGame(randomUUID(), seed), []);
	await page.addInitScript((raw) => {
		if (!sessionStorage.getItem('retail.guest')) sessionStorage.setItem('retail.guest', raw);
	}, raw);
	await page.goto('/en?game=guest');
	await expect(page.getByText('Day 1 of 365', { exact: true })).toBeVisible();
	const realQuota = await page.evaluate(() => {
		let good = 0,
			bad = 16 * 1024 * 1024;
		let limitObserved = false;
		while (bad - good > 1) {
			const middle = Math.floor((good + bad) / 2);
			try {
				sessionStorage.setItem('quota-padding', 'x'.repeat(middle));
				good = middle;
			} catch (cause) {
				if (!(cause instanceof DOMException) || cause.name !== 'QuotaExceededError') throw cause;
				limitObserved = true;
				bad = middle;
			}
		}
		return limitObserved;
	});
	expect(realQuota).toBe(true);
	const next = page.getByRole('button', { name: 'Next day', exact: true });
	await next.press('Enter');
	await expect(page.getByRole('main').getByRole('alert')).toContainText(
		'Your previous save is unchanged.'
	);
	const read = () => page.evaluate(() => sessionStorage.getItem('retail.guest'));
	expect(await read()).toBe(raw);
	await page.reload();
	expect(await read()).toBe(raw);
	await page.evaluate(() => {
		sessionStorage.removeItem('quota-padding');
	});
	await next.press('Enter');
	await expect(page.getByRole('heading', { name: 'Day report 1' })).toBeVisible();
	const saved = decodeGuest(JSON.parse((await read()) ?? 'null'));
	expect(saved?.game).toMatchObject({ day: 2, revision: 2 });
});

// This is a balanced, live two-outlet free-play save, not padded JSON. A first read
// of V9 must remain non-destructive; only an accepted command can write the new representation.
test('compresses a large V9 campaign on the next real day and retains the compressed save on failure', async ({
	page,
}) => {
	test.setTimeout(60_000);
	const generated = play(1, 'combined', 0.5, 930, 3);
	const { reports, ...snapshot } = generated.game;
	const raw = JSON.stringify({ ...snapshot, format: 9, operations: generated.entries });
	expect(raw.length).toBeGreaterThan(2_500_000);
	expect(raw.length).toBeLessThan(3_200_000);
	const prior = decodeGuest(JSON.parse(raw));
	assert(prior);
	expect(prior.audit.status).toBe('balanced');
	expect(prior.game.campaign?.result).toBe('won');
	await page.addInitScript((initial) => {
		if (!sessionStorage.getItem('retail.guest')) sessionStorage.setItem('retail.guest', initial);
	}, raw);
	await page.goto('/en?game=guest');
	await expect(
		page.getByText('Free play · Day ' + String(prior.game.day), { exact: true })
	).toBeVisible();
	const read = () => page.evaluate(() => sessionStorage.getItem('retail.guest'));
	expect(await read()).toBe(raw);
	const next = page.getByRole('button', { name: 'Next day', exact: true });
	await next.press('Enter');
	await expect(
		page.getByRole('heading', { name: 'Day report ' + String(prior.game.day), exact: true })
	).toBeVisible();
	const compressed = await read();
	assert(compressed);
	expect(compressed.length).toBeLessThan(raw.length / 2);
	const parsed = unpack(compressed);
	expect(parsed.audit.status).toBe('balanced');
	expect(parsed.game.day).toBe(prior.game.day + 1);
	expect(parsed.game.economyVersion).toBe(3);
	expect(parsed.game.campaign).toEqual(prior.game.campaign);
	expect(parsed.entries.slice(0, -1)).toEqual(prior.entries);

	// The preceding test already fills a real browser's quota. Here force a
	// single packed-slot failure to make testing the rollback branch deterministic.
	await page.evaluate(() => {
		const set = Storage.prototype.setItem.bind(sessionStorage);
		let injected = false;
		Storage.prototype.setItem = function (key, value) {
			if (key === 'retail.guest' && value.startsWith('retail.guest:gzip1:') && !injected) {
				injected = true;
				throw new DOMException('Synthetic write failure', 'QuotaExceededError');
			}
			set(key, value);
		};
	});
	await next.press('Enter');
	await expect(page.getByRole('main').getByRole('alert')).toContainText(
		'Your previous save is unchanged.'
	);
	expect(await read()).toBe(compressed);

	await page.reload();
	await expect(
		page.getByText('Free play · Day ' + String(parsed.game.day), { exact: true })
	).toBeVisible();
	expect(await read()).toBe(compressed);
	await next.press('Enter');
	await expect(
		page.getByRole('heading', { name: 'Day report ' + String(parsed.game.day), exact: true })
	).toBeVisible();
	const saved = await read();
	assert(saved);
	const recovered = unpack(saved);
	expect(recovered.audit.status).toBe('balanced');
	expect(recovered.game.day).toBe(parsed.game.day + 1);
	expect(recovered.game.campaign).toEqual(prior.game.campaign);
	expect(recovered.entries.slice(0, -1)).toEqual(parsed.entries);
});

function unpack(value: string) {
	const envelope = /^retail\.guest:gzip1:(\d+):([A-Za-z0-9+/=]+)$/u.exec(value);
	assert(envelope?.[2]);
	const decoded = gunzipSync(Buffer.from(envelope[2], 'base64'), {
		maxOutputLength: 24 * 1024 * 1024,
	});
	assert.equal(Number(envelope[1]), decoded.length);
	const game = decodeGuest(JSON.parse(decoded.toString('utf8')));
	assert(game);
	return game;
}
