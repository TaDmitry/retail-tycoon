import { randomUUID } from 'node:crypto';

import { expect, type Page, test } from '@playwright/test';
import { decodeGuest, FORMAT, isGame } from '@retail-tycoon/game-core';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const stored = (page: Page) => page.evaluate(() => sessionStorage.getItem('retail.guest'));
const home = (page: Page) => page.getByRole('link', { name: 'Back to home' }).click();
const day = (page: Page) => page.getByText('Day 1 of 365');

test('guest resumes the same run, cancels reset and retains the save on quota failure', async ({
	page,
}) => {
	const calls: string[] = [];
	page.on('request', (req) => {
		if (req.url().includes('/api/v1/game')) calls.push(req.method());
	});
	await page.goto('/en');
	await button(page, 'Play').click();
	const dialog = page.getByRole('dialog');
	await expect(dialog).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(dialog.getByRole('button', { name: 'Play without an account' })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(day(page)).toBeVisible();
	await expect(page.getByText('$10,000.00')).toBeVisible();
	await expect(page.getByText('$0.00')).toBeVisible();
	await expect(page.getByText('Kiosk · Rented kiosk', { exact: true })).toBeVisible();
	await button(page, 'Inventory').click();
	const inventory = page.getByRole('region', { name: 'Inventory' });
	await expect(
		inventory.getByRole('table', { name: 'Inventory' }).getByRole('rowheader')
	).toHaveCount(14);
	await expect(inventory.getByText('Capacity used 0 / 500')).toBeVisible();
	const search = inventory.getByRole('textbox', { name: 'Search products' });
	await search.fill('MILK');
	await expect(inventory.getByRole('rowheader', { name: 'Milk', exact: true })).toBeVisible();
	await expect(
		inventory.getByRole('table', { name: 'Inventory' }).getByRole('rowheader')
	).toHaveCount(1);
	await inventory.getByRole('combobox', { name: 'Availability' }).selectOption('in');
	await expect(inventory.getByRole('status')).toHaveText('No products match these filters.');
	await button(page, 'Reset filters').click();
	await inventory.getByRole('combobox', { name: 'Category' }).selectOption('dairy');
	await expect(
		inventory.getByRole('table', { name: 'Inventory' }).getByRole('rowheader')
	).toHaveCount(2);
	await expect(day(page)).toBeVisible();
	const first = await stored(page);
	expect(isGame(decodeGuest(JSON.parse(first ?? 'null'))?.game)).toBe(true);
	await page.reload();
	await expect(day(page)).toBeVisible();
	await home(page);
	await button(page, 'Play').click();
	await button(page, 'Continue guest game').click();
	await expect(day(page)).toBeVisible();
	expect(await stored(page)).toBe(first);
	await page.getByRole('link', { name: 'Русский' }).click();
	await expect(page.getByText('День 1 из 365')).toBeVisible();
	await expect(page.getByText('Ларёк · Арендованный ларёк', { exact: true })).toBeVisible();
	await button(page, 'Склад').click();
	const russianInventory = page.getByRole('region', { name: 'Склад' });
	await russianInventory.getByRole('textbox', { name: 'Поиск товаров' }).fill('ХЛЕБ');
	await expect(
		russianInventory.getByRole('rowheader', { name: 'Хлеб', exact: true })
	).toBeVisible();
	await expect(
		russianInventory.getByRole('table', { name: 'Склад' }).getByRole('rowheader')
	).toHaveCount(1);
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= document.documentElement.clientWidth
		)
	).toBe(true);
	await page.getByRole('link', { name: 'На главную' }).click();
	await button(page, 'Играть').click();
	await button(page, 'Начать новую игру').click();
	await expect(button(page, 'Отмена')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(button(page, 'Начать новую игру')).toBeFocused();
	expect(await stored(page)).toBe(first);
	await page.evaluate(() => {
		Storage.prototype.setItem = () => {
			throw new DOMException('Full', 'QuotaExceededError');
		};
	});
	await button(page, 'Начать новую игру').click();
	await button(page, 'Удалить прогресс и начать заново').click();
	await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Недостаточно места');
	expect(await stored(page)).toBe(first);
	await button(page, 'Продолжить гостевую игру').click();
	await expect(page.getByText('День 1 из 365')).toBeVisible();
	expect(calls).toEqual([]);
	expect((await page.request.get('/api/v1/game')).status()).toBe(401);
});

test('retains invalid and incompatible saves until confirmed and handles blocked storage', async ({
	page,
}) => {
	await page.goto('/en');
	await page.evaluate(() => {
		sessionStorage.setItem('retail.guest', '{');
	});
	await button(page, 'Play').click();
	await expect(page.getByRole('dialog').getByRole('alert')).toContainText('damaged');
	expect(await stored(page)).toBe('{');
	await page.evaluate((format) => {
		sessionStorage.setItem('retail.guest', JSON.stringify({ format }));
	}, FORMAT + 1);
	await button(page, 'Try again').click();
	await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Unsupported');
	await button(page, 'Start a new game').click();
	await button(page, 'Delete progress and start over').click();
	await expect(day(page)).toBeVisible();
	const game = await stored(page);
	await home(page);
	await page.evaluate(() => {
		Object.defineProperty(window, 'sessionStorage', {
			configurable: true,
			get() {
				throw new DOMException('Denied', 'SecurityError');
			},
		});
	});
	await button(page, 'Play').click();
	await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Allow tab storage');
	await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
	await page.reload();
	expect(await stored(page)).toBe(game);
});

test('checks the real account slot, retries a failed read and replaces only after confirmation', async ({
	page,
}) => {
	await page.goto('/en');
	await button(page, 'Register').click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('textbox', { name: 'Email' }).fill(randomUUID() + '@example.test');
	await dialog.getByLabel(/^Password\*?$/u).fill('a-sufficiently-long-test-password');
	await dialog.getByRole('button', { name: 'Register' }).click();
	await button(page, 'Play').click();
	await expect(day(page)).toBeVisible();
	await expect(page.getByText('Account game')).toBeVisible();
	await button(page, 'Inventory').click();
	await expect(page.getByRole('table', { name: 'Inventory' }).getByRole('rowheader')).toHaveCount(
		14
	);
	await expect(day(page)).toBeVisible();
	expect(await stored(page)).toBeNull();
	const snapshot = async () => (await page.request.get('/api/v1/game')).json() as Promise<unknown>;
	const original = await snapshot();
	const release = Promise.withResolvers<undefined>();
	await page.route(
		'**/api/v1/game',
		async (route) => {
			await release.promise;
			await route.fulfill({ status: 503, json: { code: 'INFRASTRUCTURE_UNAVAILABLE' } });
		},
		{ times: 1 }
	);
	await home(page);
	try {
		await expect(page.getByRole('status')).toHaveText('Checking for a saved game…');
		await expect(button(page, 'Please wait')).toBeDisabled();
		await expect(button(page, 'Play')).toHaveCount(0);
	} finally {
		release.resolve(undefined);
	}
	await expect(page.getByRole('status')).toHaveText('We couldn’t check for a saved game.');
	await expect(button(page, 'Play')).toHaveCount(0);
	await button(page, 'Try again').press('Enter');
	await expect(button(page, 'Continue game')).toBeFocused();
	await button(page, 'Continue game').click();
	await expect(day(page)).toBeVisible();
	await home(page);
	const reset = button(page, 'Start a new game');
	await page.evaluate(() => {
		document.documentElement.style.fontSize = '200%';
	});
	await reset.press('Enter');
	await expect(dialog).toBeFocused();
	await expect(dialog).toContainText('permanently deletes');
	await page.keyboard.press('Tab');
	await expect(button(page, 'Cancel')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(reset).toBeFocused();
	expect(await snapshot()).toEqual(original);
	await reset.click();
	await button(page, 'Delete progress and start over').click();
	await expect(day(page)).toBeVisible();
	expect(await snapshot()).not.toEqual(original);
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= document.documentElement.clientWidth
		)
	).toBe(true);
});
