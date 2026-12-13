import { randomUUID } from 'node:crypto';

import { expect, type Page, test } from '@playwright/test';
import { decodeGuest, type Game } from '@retail-tycoon/game-core';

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
		await dialog.getByRole('textbox', { name: 'Email' }).fill(randomUUID() + '@example.test');
		await dialog.getByLabel(/^Password\*?$/u).fill('a-sufficiently-long-test-password');
		await dialog.getByRole('button', { name: 'Register' }).click();
		await button(page, 'Play').click();
	}

	return { raw, snapshot, dialog };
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
for (const mode of ['guest', 'account'] as const) {
	test(mode + ' saves purchases and prices across reloads', async ({ page }) => {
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
		expect(ready.outlet.stock[0]).toMatchObject({
			quantity: 100,
			totalCostCents: 10000,
			retailCents: 110,
		});
		expect(ready.outlet.stock[2]).toMatchObject({ quantity: 50, totalCostCents: 6000 });
		expect(guest ? traffic : await raw()).toEqual(guest ? [] : null);
	});
}
