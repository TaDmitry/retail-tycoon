import { expect, type Page, test } from '@playwright/test';

import { iterationFixture as fixture } from './iteration-fixture';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

for (const mode of ['guest', 'account'] as const) {
	test(
		mode + ' skips or reopens guidance and uses the normal buy, reprice and advance actions',
		async ({ page, baseURL }) => {
			const seeded = await fixture(page, mode, baseURL);
			const guide = page.getByRole('region', { name: 'First day guide' });
			await expect(guide).toBeVisible();
			await button(page, 'Skip guide').press('Enter');
			await expect(guide).toHaveCount(0);
			await expect(button(page, 'Show first day guide')).toBeFocused();
			expect(await seeded.read()).toEqual(seeded.game);
			await page.reload();
			await expect(guide).toHaveCount(0);
			await button(page, 'Show first day guide').press('Enter');
			await expect(guide).toBeFocused();
			await page.goto('/ru?game=' + mode);
			await expect(page.getByRole('region', { name: 'Подсказки для первого дня' })).toBeVisible();
			await expect(button(page, 'Пополнить полки')).toBeVisible();
			await page.goto('/en?game=' + mode);
			await guide.getByRole('button', { name: 'Stock the shelves', exact: true }).press('Enter');
			await expect(page.getByRole('heading', { name: /^Purchases ·/u })).toBeFocused();
			const quantity = page.getByRole('textbox', { name: /Quantity.*Bread/u });
			await quantity.fill('20');
			await button(page, 'Review order').press('Enter');
			const purchase = page.getByRole('dialog', { name: 'Review order' });
			await expect(purchase).toBeFocused();
			await page.keyboard.press('Tab');
			await expect(
				purchase.getByRole('button', { name: 'Confirm purchase', exact: true })
			).toBeFocused();
			await page.keyboard.press('Enter');
			await expect(page.getByText('Order received. Inventory updated.')).toBeVisible();

			await button(page, 'Overview').press('Enter');
			await guide.getByRole('button', { name: 'Check selling prices', exact: true }).press('Enter');
			await expect(page.getByRole('heading', { name: 'Inventory', exact: true })).toBeFocused();
			await page.getByRole('button', { name: /Edit price.*Bread/u }).press('Enter');
			await page.getByRole('textbox', { name: 'New price in USD' }).fill('1.30');
			await button(page, 'Save price').press('Enter');
			await expect(page.getByText('Price saved.')).toBeVisible();
			expect((await seeded.read()).outlets[0].stock[0]).toMatchObject({
				quantity: 20,
				retailCents: 130,
			});
			await button(page, 'Overview').press('Enter');
			await guide.getByRole('button', { name: 'Run the first day', exact: true }).press('Enter');
			await expect(page.getByRole('heading', { name: 'Day report 1' })).toBeVisible();
			const closed = await seeded.read();
			expect(closed.day).toBe(2);
			expect(closed.reports[0]?.sold).toBeGreaterThan(0);
			expect(closed.revision).toBe(4);
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= document.documentElement.clientWidth
				)
			).toBe(true);
		}
	);
}
