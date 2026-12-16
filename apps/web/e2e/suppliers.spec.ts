import { expect, type Locator, type Page, test } from '@playwright/test';

import { iterationFixture } from './iteration-fixture';

const button = (root: Page | Locator, name: string) =>
	root.getByRole('button', { name, exact: true });
const figure = (root: Page | Locator, name: string) =>
	root.getByText(name, { exact: true }).locator('xpath=following-sibling::dd[1]');

async function supplierPanel(page: Page) {
	await button(page, 'Purchases').press('Enter');
	await button(page, 'Suppliers').press('Enter');
	return page.getByRole('region', { name: 'Supplier contracts' });
}

async function review(page: Page, panel: Locator, product: string, quantity: number) {
	await panel.getByRole('combobox', { name: 'Product', exact: true }).selectOption(product);
	await panel
		.getByRole('textbox', { name: 'Delivery quantity', exact: true })
		.fill(String(quantity));
	await button(panel, 'Review contract').press('Enter');
	const dialog = page.getByRole('dialog', { name: 'Review contract' });
	await expect(dialog).toBeFocused();
	return dialog;
}

async function fits(page: Page) {
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
		await page.evaluate(() => document.documentElement.clientWidth)
	);
}

for (const mode of ['guest', 'account'] as const) {
	test(
		mode + ' receives, reconciles and cancels supplier contracts across a bulk run',
		async ({ page, baseURL }) => {
			const seeded = await iterationFixture(page, mode, baseURL);
			const before = await seeded.read();
			const panel = await supplierPanel(page);
			const bread = await review(page, panel, 'bread', 75);
			await expect(figure(bread, 'First delivery day')).toHaveText('4');
			await expect(figure(bread, 'Volume discount')).toHaveText('10%');
			await expect(figure(bread, 'List price per unit')).toHaveText('$1.00');
			await expect(figure(bread, 'Unit price')).toHaveText('$0.90');
			await expect(figure(bread, 'Price per delivery')).toHaveText('75 × $0.90 = $67.50');
			await fits(page);
			await page.keyboard.press('Escape');
			await expect(button(panel, 'Review contract')).toBeFocused();
			expect(await seeded.read()).toEqual(before);
			const actualBread = await review(page, panel, 'bread', 75);
			await button(actualBread, 'Create contract').press('Enter');
			await expect(actualBread).toHaveCount(0);
			const milk = await review(page, panel, 'milk', 500);
			await expect(figure(milk, 'First delivery day')).toHaveText('6');
			await button(milk, 'Create contract').press('Enter');
			await expect(milk).toHaveCount(0);
			const configured = await seeded.read();
			expect(configured.businessCents).toBe(before.businessCents);
			expect(configured.outlets).toEqual(before.outlets);
			expect(configured.contracts).toMatchObject([
				{ productId: 'bread', unitCents: 90, quantity: 75, nextDay: 4 },
				{ productId: 'milk', quantity: 500, nextDay: 6 },
			]);

			await button(page, 'Automation').press('Enter');
			await button(page, 'Create rule').press('Enter');
			const editor = page.getByRole('dialog', { name: 'Create rule' });
			await editor.getByRole('textbox', { name: 'Stock threshold' }).fill('30');
			await editor.getByRole('textbox', { name: 'Order quantity' }).fill('100');
			await editor.getByRole('combobox', { name: 'Purchase mode' }).selectOption('adaptive');
			await button(editor, 'Save rule').press('Enter');
			await expect(editor).toHaveCount(0);
			await button(page, 'Run several days').press('Enter');
			const batch = page.getByRole('dialog', { name: 'Run several days' });
			await batch.getByRole('combobox', { name: 'Period' }).selectOption('7');
			await button(batch, 'Confirm batch').press('Enter');
			await expect(page.getByText('Completed days · 7 / 7', { exact: true })).toBeVisible();
			const completed = await seeded.read();
			expect(completed.day).toBe(8);
			expect(completed.reports[3]).toMatchObject({
				day: 4,
				supplierSpendCents: 6750,
				automation: { items: [[1, 'bread', 0, 'threshold']] },
			});
			expect(completed.reports[5]?.supplierSpendCents).toBeUndefined();
			expect(completed.reports[6]?.supplierSpendCents).toBe(6750);

			await button(page, 'Daily reports').press('Enter');
			await page.getByRole('combobox', { name: 'Daily reports' }).selectOption('4');
			await expect(page.getByRole('heading', { name: 'Day report 4' })).toBeVisible();
			await expect(figure(page, 'Supplier deliveries paid')).toHaveText('$67.50');

			const contracts = await supplierPanel(page);
			const history = contracts.getByRole('region', { name: 'Delivery history' });
			const result = history.getByRole('combobox', { name: 'Delivery result', exact: true });
			await result.selectOption('skipped');
			const skipped = history
				.locator('summary')
				.filter({ hasText: 'Day 6 · Outlet 1 · Milk · Skipped' });
			await skipped.press('Enter');
			const skippedDetails = skipped.locator('..');
			await expect(
				skippedDetails.getByText('Not enough storage space. No payment was made.')
			).toBeVisible();
			await expect(figure(skippedDetails, 'Amount paid')).toHaveText('$0.00');
			await expect(button(skippedDetails, 'Open financial operation')).toHaveCount(0);
			await expect(history.locator('summary').filter({ hasText: 'Bread · Delivered' })).toHaveCount(
				0
			);

			await result.selectOption('purchased');
			await expect(skipped).toHaveCount(0);
			const delivery = history
				.locator('summary')
				.filter({ hasText: 'Day 4 · Outlet 1 · Bread · Delivered' });
			await delivery.press('Enter');
			await button(delivery.locator('..'), 'Open financial operation').press('Enter');
			await expect(page.getByRole('searchbox')).toHaveValue(/:-80$/u);
			const receipt = page
				.locator('summary')
				.filter({ hasText: 'Day 4 · Stock purchase · Supplier · Bread' });
			await expect(receipt).toBeVisible();
			await expect(receipt.locator('xpath=ancestor::tr[1]')).toContainText('-$67.50');
			await expect(figure(receipt.locator('..'), 'Source')).toHaveText('Supplier');
			await expect(figure(receipt.locator('..'), 'Change in inventory value')).toHaveText('$67.50');

			const active = (await supplierPanel(page)).getByRole('region', {
				name: 'Active contracts at this outlet',
			});
			const milkCard = active.getByRole('heading', { name: 'Milk', exact: true }).locator('..');
			await expect(figure(milkCard, 'Next delivery day')).toHaveText('11');
			await button(milkCard, 'Cancel contract').press('Enter');
			const cancel = page.getByRole('dialog', { name: 'Cancel contract' });
			await button(cancel, 'Confirm cancellation').press('Enter');
			await expect(cancel).toHaveCount(0);
			const cancelled = await seeded.read();
			expect(cancelled.outlets).toEqual(completed.outlets);
			expect(cancelled.businessCents).toBe(completed.businessCents);
			expect(cancelled.reports).toEqual(completed.reports);
			expect(cancelled.contracts?.map(({ productId }) => productId)).toEqual(['bread']);
			await page.reload();
			const after = await supplierPanel(page);
			await expect(after.getByRole('heading', { name: 'Milk', exact: true })).toHaveCount(0);
			await expect(
				after.locator('summary').filter({ hasText: 'Day 6 · Outlet 1 · Milk · Skipped' })
			).toBeVisible();
			await expect(
				after.locator('summary').filter({ hasText: 'Day 4 · Outlet 1 · Bread · Delivered' })
			).toBeVisible();
			await fits(page);
		}
	);
}
