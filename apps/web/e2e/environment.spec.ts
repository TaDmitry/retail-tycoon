import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { expect, type Locator, type Page, test } from '@playwright/test';
import { execute, type Game } from '@retail-tycoon/game-core';

import { iterationFixture } from './iteration-fixture';

const button = (root: Page | Locator, name: string) =>
	root.getByRole('button', { name, exact: true });
const beforeDay = (reports: Game['reports'], day: number) => reports.find((row) => row.day === day);
const seed = '00000000-0000-4000-8000-000000000011';

function successive(initial: Game, days: number) {
	let game = initial;
	for (let i = 0; i < days; i++) {
		const result = execute(game, {
			gameId: game.id,
			revision: game.revision,
			commandId: randomUUID(),
			outletId: null,
			kind: 'advance',
			day: game.day,
		});
		if ('error' in result) throw Error(result.error);
		game = result.game;
	}
	return game;
}

async function offer(page: Page, name: string, replacement: boolean) {
	await button(page, 'Marketing').press('Enter');
	const card = page.getByRole('heading', { name, exact: true }).locator('..');
	await button(card, 'Review campaign').press('Enter');
	const dialog = page.getByRole('dialog', {
		name: replacement ? 'Replace campaign' : 'Review campaign',
	});
	await expect(dialog).toBeFocused();
	return dialog;
}

async function batch(page: Page, days: '7' | '30') {
	// Clear only the previous cursor. The committed simulation remains in the save.
	const clear = button(page, 'Clear batch');
	if (await clear.isVisible()) await clear.press('Enter');
	await button(page, 'Run several days').press('Enter');
	const dialog = page.getByRole('dialog', { name: 'Run several days' });
	await dialog.getByRole('combobox', { name: 'Period' }).selectOption(days);
	await button(dialog, 'Confirm batch').press('Enter');
	await expect(
		page.getByRole('progressbar', {
			name: 'Completed days · ' + days + ' / ' + days,
			exact: true,
		})
	).toBeVisible({ timeout: days === '30' ? 15000 : 5000 });
}

async function configureSupplyAndRule(page: Page) {
	await button(page, 'Purchases').press('Enter');
	await button(page, 'Suppliers').press('Enter');
	const suppliers = page.getByRole('region', { name: 'Supplier contracts' });
	await suppliers.getByRole('combobox', { name: 'Product', exact: true }).selectOption('bread');
	await suppliers.getByRole('textbox', { name: 'Delivery quantity', exact: true }).fill('75');
	await button(suppliers, 'Review contract').press('Enter');
	const supply = page.getByRole('dialog', { name: 'Review contract' });
	await button(supply, 'Create contract').press('Enter');
	await expect(supply).toHaveCount(0);
	await button(page, 'Automation').press('Enter');
	await button(page, 'Create rule').press('Enter');
	const rule = page.getByRole('dialog', { name: 'Create rule' });
	await rule.getByRole('textbox', { name: 'Stock threshold' }).fill('30');
	await rule.getByRole('textbox', { name: 'Order quantity' }).fill('100');
	await rule.getByRole('combobox', { name: 'Purchase mode' }).selectOption('adaptive');
	await button(rule, 'Save rule').press('Enter');
	await expect(rule).toHaveCount(0);
}

for (const mode of ['guest', 'account'] as const) {
	test(
		mode + ' reconciles ads, events, adaptation and suppliers across 7 and 30 days',
		async ({ page, baseURL }) => {
			const seeded = await iterationFixture(page, mode, baseURL, 8, { economyVersion: 3, seed });
			const leaflets = await offer(page, 'Leaflets', false);
			await button(leaflets, 'Start campaign').press('Enter');
			await expect(leaflets).toHaveCount(0);
			const first = await seeded.read();
			expect(first.marketingCents).toBe(10000);
			expect(first.businessCents).toBe(seeded.game.businessCents - 10000);
			expect(first.reports).toEqual(seeded.game.reports);
			const online = await offer(page, 'Online ad', true);
			await expect(
				online.getByText(
					'The new campaign replaces the current one. Its unused days are not refunded.'
				)
			).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(online).toHaveCount(0);
			expect(await seeded.read()).toEqual(first);
			await offer(page, 'Online ad', true);
			await button(online, 'Confirm replacement').press('Enter');
			await expect(online).toHaveCount(0);
			const ads = await seeded.read();
			expect(ads.marketingCents).toBe(40000);
			expect(
				ads.campaigns?.map(({ offerId, startDay, endDay }) => [offerId, startDay, endDay])
			).toEqual([['online', 8, 37]]);
			await button(page, 'Open financial operation').press('Enter');
			const id = ads.campaigns?.[0]?.campaignId;
			assert(id);
			await expect(page.getByRole('searchbox')).toHaveValue(id + ':1');
			const adReceipt = page.locator('summary').filter({ hasText: 'Day 8 · Advertising' });
			await expect(adReceipt).toBeFocused();
			await expect(adReceipt.locator('..').getByText('Online ad', { exact: true })).toBeVisible();
			await expect(adReceipt.locator('xpath=ancestor::tr[1]')).toContainText('-$300.00');

			await configureSupplyAndRule(page);
			const prepared = await seeded.read();
			await batch(page, '7');
			const week = await seeded.read();
			expect(week).toEqual(successive(prepared, 7));
			expect(week.reports.slice(0, 7)).toEqual(seeded.game.reports);
			expect(beforeDay(week.reports, 11)).toMatchObject({
				visitors: 0,
				sold: 0,
				supplierSpendCents: 6750,
				environment: [{ event: 'outage', trafficBps: 0 }],
			});
			expect(beforeDay(week.reports, 13)?.environment?.[0]).toMatchObject({
				event: 'theft',
				cashLossCents: 2000,
			});
			expect(beforeDay(week.reports, 14)?.environment?.[0]).toMatchObject({
				event: 'festival',
				trafficBps: 14500,
			});
			expect(
				week.forecasts[0]?.products.find(({ productId }) => productId === 'bread')?.count
			).toBe(13);

			await button(page, 'Daily reports').press('Enter');
			await button(page, 'Events').press('Enter');
			const history = page.getByRole('region', { name: 'Event journal' });
			const loss = history.locator('summary').filter({ hasText: 'Day 13 · Outlet 1 · Theft' });
			await loss.press('Enter');
			await button(loss.locator('..'), 'Open financial operation').press('Enter');
			await expect(page.getByRole('searchbox')).toHaveValue(/:-120$/u);
			const receipt = page.locator('summary').filter({ hasText: 'Day 13 · Event loss' });
			await expect(receipt).toBeFocused();
			await expect(receipt.locator('xpath=ancestor::tr[1]')).toContainText('-$20.00');
			await expect(receipt.locator('..').getByText('Theft', { exact: true })).toBeVisible();

			await batch(page, '30');
			const month = await seeded.read();
			expect(month).toEqual(successive(week, 30));
			expect(month.day).toBe(45);
			expect(month.campaigns).toBeUndefined();
			expect(beforeDay(month.reports, 37)?.environment?.[0]?.offerId).toBe('online');
			expect(beforeDay(month.reports, 38)?.environment?.[0]?.offerId ?? null).toBeNull();
			await page.reload();
			expect(await seeded.read()).toEqual(month);
		}
	);
}
