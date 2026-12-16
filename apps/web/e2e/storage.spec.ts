import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import { createGame, decodeGuest, encodeGuest } from '@retail-tycoon/game-core';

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
