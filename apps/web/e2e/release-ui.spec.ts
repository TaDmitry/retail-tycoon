import { expect, test } from '@playwright/test';

import { iterationFixture } from './iteration-fixture';

test('catalog filters preserve the draft and native tables expose stock and period-specific finances', async ({
	page,
	baseURL,
}) => {
	const game = await iterationFixture(page, 'guest', baseURL, 1, { economyVersion: 3 });
	const button = (name: string) => page.getByRole('button', { name, exact: true });
	await button('Purchases').press('Enter');
	const bread = page.getByRole('textbox', { name: 'Quantity · Bread', exact: true });
	await bread.fill('20');
	const search = page.getByRole('searchbox', { name: 'Search products', exact: true });
	await search.fill('milk');
	await expect(bread).toHaveCount(0);
	await expect(page.getByRole('textbox', { name: 'Quantity · Milk', exact: true })).toBeVisible();
	await page.getByRole('combobox', { name: 'Category', exact: true }).selectOption('bakery');
	await expect(page.getByText('No products match these filters.', { exact: true })).toBeVisible();
	await button('Reset filters').press('Enter');
	await expect(bread).toHaveValue('20');
	await button('Review order').press('Enter');
	await button('Confirm purchase').press('Enter');
	await expect(page.getByRole('dialog')).toHaveCount(0);

	await button('Inventory').press('Enter');
	const inventory = page.getByRole('table', { name: 'Inventory', exact: true });
	await expect(inventory.getByRole('columnheader')).toHaveText([
		'Product',
		'Quantity',
		'Retail price',
	]);
	const row = inventory
		.getByRole('rowheader', { name: 'Bread', exact: true })
		.locator('xpath=ancestor::tr[1]');
	await expect(row.getByRole('cell', { name: '20', exact: true })).toBeVisible();

	await button('Next day').press('Enter');
	await expect(page.getByRole('heading', { name: 'Day report 1', exact: true })).toBeVisible();
	await button('Next day').press('Enter');
	await expect(page.getByRole('heading', { name: 'Day report 2', exact: true })).toBeVisible();
	await button('Finances').press('Enter');
	const finance = page.getByRole('table', { name: 'Financial journal', exact: true });
	await expect(finance.getByRole('columnheader')).toHaveText([
		'Operation',
		'Outlet',
		'Cash change',
	]);
	await page.getByRole('spinbutton', { name: 'From day', exact: true }).fill('2');
	await page.getByRole('spinbutton', { name: 'Through day', exact: true }).fill('2');
	await button('Apply filters').press('Enter');
	await expect(finance.locator('summary').filter({ hasText: 'Day 2 · Day closing' })).toBeVisible();
	await expect(finance.locator('summary').filter({ hasText: 'Day 1 ·' })).toHaveCount(0);
	expect((await game.read()).day).toBe(3);
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
		await page.evaluate(() => document.documentElement.clientWidth)
	);
});
