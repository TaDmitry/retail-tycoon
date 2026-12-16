import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseEnv } from 'node:util';

import { expect, type Locator, type Page, test } from '@playwright/test';
import {
	type Command,
	createGame,
	decodeGuest,
	developmentQuote,
	encodeGuest,
	type Entry,
	execute,
	type Game,
	type Intent,
	outletRules,
	pack,
	snapshot,
	version,
} from '@retail-tycoon/game-core';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function confirmWithKeyboard(page: Page, dialog: Locator, name: string) {
	await expect(dialog).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(dialog.getByRole('button', { name, exact: true })).toBeFocused();
	await page.keyboard.press('Enter');
}

const slot = 'retail.guest';
const seed = '00000000-0000-4000-8000-000000000001';
// A single test account per worker keeps the production registration rate limit in scope.
let financeEmail: string | undefined;

async function fixture(page: Page, mode: 'account' | 'guest', baseURL: string | undefined) {
	if (!baseURL) throw Error('Missing base URL');
	const entries: Entry[] = [];
	const guest = mode === 'guest';
	let game = createGame(randomUUID(), seed, 2);
	const url = '/en?game=' + mode;
	const api = '/api/v1/game';
	const headers = { origin: baseURL };
	if (guest) {
		const raw = encodeGuest(game, entries);
		await page.addInitScript(
			({ slot, raw }) => {
				if (sessionStorage.getItem(slot) === null) sessionStorage.setItem(slot, raw);
			},
			{ slot, raw }
		);
	} else {
		const email = financeEmail ?? randomUUID() + '@example.test';
		const auth = await page.request.post(financeEmail ? '/api/auth/login' : '/api/auth/register', {
			headers,
			data: { email, password: 'finance-only-test-password' },
		});
		expect(auth.status()).toBe(201);
		financeEmail = email;
		const current = await page.request.get(api);
		expect(current.status()).toBe(200);
		const previous = ((await current.json()) as { game: Game | null }).game;
		const creation = await page.request.post(api, {
			headers,
			data: previous ? { kind: 'replace', saveVersion: version(previous) } : { kind: 'start' },
		});
		expect(creation.status()).toBe(201);
		game = ((await creation.json()) as { game: Game }).game;
		// The finance assertions require profit from the first day. Seed the new save before any command.
		expect(game.revision).toBe(1);
		game = createGame(game.id, seed, 2);
		await updateAccountFixture(game, snapshot(game));
	}
	async function post(intent: Intent, outletId: number | null) {
		const cmd: Command = {
			...intent,
			gameId: game.id,
			revision: game.revision,
			commandId: randomUUID(),
			outletId,
		};
		if (guest) {
			const result = execute(game, cmd);
			if ('error' in result) throw Error(result.error);
			game = result.game;
			entries.push(pack(cmd, result.effect));
		} else {
			const response = await page.request.post(api, { headers, data: cmd });
			expect(response.status()).toBe(201);
			game = ((await response.json()) as { game: Game }).game;
		}
	}
	async function flush() {
		if (guest)
			await page.evaluate(
				({ slot, raw }) => {
					sessionStorage.setItem(slot, raw);
				},
				{
					slot,
					raw: encodeGuest(game, entries),
				}
			);
		await page.reload();
	}

	return {
		async refresh() {
			if (guest) {
				const raw = await page.evaluate((key) => sessionStorage.getItem(key), slot);
				const saved = decodeGuest(JSON.parse(raw ?? 'null'));
				if (!saved) throw Error('Invalid guest fixture');
				game = saved.game;
				entries.splice(0, entries.length, ...saved.entries);
			} else {
				game = ((await (await page.request.get(api)).json()) as { game: Game }).game;
			}
			return game;
		},
		async replaceSnapshot(state: object) {
			if (guest) {
				const raw = JSON.stringify({ ...state, operations: entries });
				await page.evaluate(
					({ slot, raw }) => {
						sessionStorage.setItem(slot, raw);
					},
					{ slot, raw }
				);
			} else await updateAccountFixture(game, state);
		},
		async advanceTo(day: number) {
			while (game.day < day) await post({ kind: 'advance', day: game.day }, null);
			await flush();
		},
		async qualifyForUpgrade(withStores = false) {
			for (const product of outletRules.kiosk.products) {
				await post(
					{
						kind: 'price',
						productId: product.id,
						retailCents: Math.round(product.marketCents + product.costCents / 2),
					},
					1
				);
			}
			while (developmentQuote(game, 'upgrade', 1).error) {
				expect(game.day).toBeLessThan(60);
				const lines = outletRules.kiosk.products.flatMap((product) => {
					const quantity =
						2 * product.baseDemand -
						(game.outlets[0].stock.find((row) => row.productId === product.id)?.quantity ?? 0);
					return quantity > 0
						? [{ productId: product.id, quantity, unitCents: product.costCents }]
						: [];
				});
				await post({ kind: 'buy', lines }, 1);
				await post({ kind: 'advance', day: game.day }, null);
			}
			await post({ kind: 'buy', lines: [{ productId: 'bread', quantity: 15, unitCents: 100 }] }, 1);
			if (withStores) {
				await post({ kind: 'upgrade' }, 1);
				await post({ kind: 'open' }, 2);
			}
			await flush();
		},
		url,
	};
}

async function fits(page: Page) {
	expect(
		await page.evaluate(
			() =>
				document.documentElement.scrollWidth <= document.documentElement.clientWidth &&
				[...document.querySelectorAll('[role=dialog]')].every(
					(item) => item.scrollWidth <= item.clientWidth
				)
		)
	).toBe(true);
}

for (const mode of ['guest', 'account'] as const) {
	test(
		mode +
			' develops two stores and resumes their independent inventory, reports and finance filters',
		async ({ page, baseURL }) => {
			test.setTimeout(90_000);
			const game = await fixture(page, mode, baseURL);
			await page.goto(game.url);
			await button(page, 'Development').press('Enter');
			await expect(button(page, 'Review kiosk upgrade')).toBeDisabled();
			await expect(page.getByText('Earn more net profit before upgrading.')).toBeVisible();
			await fits(page);

			await game.qualifyForUpgrade();
			const previous = await game.refresh();
			await button(page, 'Development').press('Enter');
			await button(page, 'Review kiosk upgrade').press('Enter');
			const modal = page.getByRole('dialog', { name: 'Review kiosk upgrade' });
			await expect(modal).toBeFocused();
			await page.mouse.click(1, 1);
			await expect(modal).toBeVisible();
			await fits(page);
			await modal.getByRole('button', { name: 'Confirm development' }).press('Enter');
			await expect(page.getByText('Kiosk upgraded.')).toBeVisible();

			const upgraded = await game.refresh();
			expect(upgraded.outlets[0].stock.slice(0, 14)).toEqual(previous.outlets[0].stock);
			expect(upgraded.reports).toEqual(previous.reports);
			await button(page, 'Inventory').click();
			await expect(
				page
					.getByRole('table', { name: 'Inventory' })
					.getByRole('rowheader', { name: 'Eggs', exact: true })
			).toBeVisible();
			await button(page, 'Next day').press('Enter');
			await expect(page.getByRole('combobox', { name: 'Report scope' })).toBeVisible();

			await button(page, 'Development').press('Enter');
			await button(page, 'Review second store opening').press('Enter');
			await confirmWithKeyboard(
				page,
				page.getByRole('dialog', { name: 'Review second store opening' }),
				'Confirm development'
			);
			await expect(page.getByText('Second store opened.')).toBeVisible();
			await expect(page.getByText('Both stores are open.')).toBeFocused();
			const opened = await game.refresh();
			expect(opened.outlets[1]?.stock.every(({ quantity }) => quantity === 0)).toBe(true);

			const selector = page.getByRole('combobox', { name: 'Trading outlet' });
			await selector.selectOption('2');
			expect((await game.refresh()).revision).toBe(opened.revision);
			await button(page, 'Purchases').press('Enter');
			await page.getByRole('textbox', { name: /Quantity.*Bread/u }).fill('50');
			await button(page, 'Review order').press('Enter');
			await confirmWithKeyboard(
				page,
				page.getByRole('dialog', { name: 'Review order' }),
				'Confirm purchase'
			);
			await expect(page.getByText('Order received. Inventory updated.')).toBeVisible();
			await button(page, 'Inventory').press('Enter');
			await page.getByRole('button', { name: /Edit price.*Bread/u }).press('Enter');
			await page.getByRole('textbox', { name: 'New price in USD' }).fill('1.40');
			await button(page, 'Save price').press('Enter');
			await expect(page.getByText('Price saved.')).toBeVisible();
			const priced = await game.refresh();
			expect(priced.outlets[0]).toEqual(opened.outlets[0]);
			expect(priced.outlets[1]?.stock[0]).toMatchObject({ quantity: 50, retailCents: 140 });
			await expect(selector).toHaveValue('2');

			await button(page, 'Next day').press('Enter');
			await expect(page.getByRole('combobox', { name: 'Report scope' })).toHaveValue('0');
			await page.getByRole('combobox', { name: 'Report scope' }).selectOption('2');
			await expect(page.getByText('Closing stock, units', { exact: true }).first()).toBeVisible();
			await page.getByRole('combobox', { name: 'Report scope' }).selectOption('1');
			const closed = await game.refresh();
			expect(closed.day).toBe(priced.day + 1);
			expect(closed.revision).toBe(priced.revision + 1);
			expect(closed.reports.at(-1)?.outlets).toHaveLength(2);

			await button(page, 'Finances').press('Enter');
			await expect(page.getByText('Cash, inventory and history agree.')).toBeVisible();
			await page.getByRole('combobox', { name: 'Outlet', exact: true }).selectOption('2');
			await button(page, 'Apply filters').press('Enter');
			await expect(
				page.getByText('Day ' + String(closed.day - 1) + ' · Store opening', { exact: false })
			).toBeVisible();
			await fits(page);
			await page.reload();
			await expect(selector).toHaveValue('1');
			expect(await game.refresh()).toEqual(closed);
			await button(page, 'Finances').press('Enter');
			await expect(page.getByText('Cash, inventory and history agree.')).toBeVisible();
			await fits(page);
			await page.goto('/ru?game=' + mode);
			await button(page, 'Развитие').press('Enter');
			await expect(page.getByText('Стадия бизнеса · Торговая сеть', { exact: true })).toBeVisible();
			await fits(page);
		}
	);
}

const damagedSaveActions = {
	guest: async (page: Page) => {
		const readRaw = () => page.evaluate((key) => sessionStorage.getItem(key), slot);
		const mismatchRaw = await readRaw();
		assert.notEqual(mismatchRaw, null);
		await page.reload();
		const nextDay = button(page, 'Следующий день');
		await nextDay.waitFor({ state: 'visible' });
		assert(await nextDay.isDisabled(), 'The damaged guest save must open read-only');
		const assertUnchanged = async () => {
			assert.equal(await readRaw(), mismatchRaw);
		};
		await assertUnchanged();
		return assertUnchanged;
	},
	account: async (page: Page) => {
		await page.reload();
		await button(page, 'Следующий день').click();
		return () => Promise.resolve();
	},
};

for (const mode of ['guest', 'account'] as const) {
	test(
		mode + ' records purchases, rent and personal withdrawals in the financial workspace',
		async ({ page, baseURL }) => {
			const game = await fixture(page, mode, baseURL);
			await page.goto(game.url);
			await button(page, 'Finances').press('Enter');
			await expect(page.getByText('Cash, inventory and history agree.')).toBeVisible();
			await expect(page.getByText('Day 30 · $300.00', { exact: true })).toBeVisible();
			await expect(button(page, 'Withdraw to personal balance')).toBeDisabled();
			await fits(page);
			await button(page, 'Purchases').press('Enter');
			await page.getByRole('textbox', { name: /Quantity.*Bread/u }).fill('100');
			await button(page, 'Review order').click();
			await button(page, 'Confirm purchase').click();
			await expect(page.getByText('Order received. Inventory updated.')).toBeVisible();
			await button(page, 'Finances').click();
			const search = page.getByRole('searchbox');
			await search.fill('Хлеб');
			await button(page, 'Apply filters').click();
			const receipt = page.locator('summary').filter({ hasText: 'Stock purchase · Bread' });
			await expect(receipt).toBeVisible();
			await receipt.focus();
			await page.keyboard.press('Enter');
			await expect(page.getByText('Unit price', { exact: true })).toBeVisible();
			await expect(page.getByText('$9,600.00', { exact: true })).toBeVisible();
			const aggregate = page
				.locator('summary')
				.filter({ hasText: 'Totals for all matching operations' });
			const stockCost = aggregate
				.locator('..')
				.getByText('Stock purchases', { exact: true })
				.locator('..');
			await expect(stockCost).toBeHidden();
			await aggregate.press('Enter');
			await expect(stockCost).toBeVisible();
			await expect(stockCost).toContainText('$100.00');
			await aggregate.press('Enter');
			await expect(stockCost).toBeHidden();
			await button(page, 'Next day').click();
			await expect(page.getByRole('heading', { name: 'Day report 1' })).toBeVisible();
			await button(page, 'Finances').click();
			await expect(button(page, 'Withdraw to personal balance')).toBeEnabled();
			await button(page, 'Withdraw to personal balance').press('Enter');
			const modal = page.getByRole('dialog');
			await expect(modal).toBeFocused();
			await page.mouse.click(2, 2);
			await expect(modal).toBeVisible();
			const amount = modal.getByLabel('Amount in US dollars');
			await amount.fill('1000');
			await expect(
				modal.getByText('This amount exceeds your available earned profit.')
			).toBeVisible();
			await expect(button(page, 'Review withdrawal')).toBeDisabled();
			await amount.fill('0.01');
			await fits(page);
			await amount.press('Enter');
			await expect(button(page, 'Confirm withdrawal')).toBeVisible();
			await button(page, 'Confirm withdrawal').press('Enter');
			await expect(page.getByText('Withdrawal completed.', { exact: true })).toBeVisible();
			expect((await game.refresh()).personalCents).toBe(1);

			await game.advanceTo(30);
			await expect(page.getByText('Day 30 of 365')).toBeVisible();
			await button(page, 'Next day').press('Enter');
			await expect(page.getByRole('heading', { name: 'Day report 30' })).toBeVisible();
			await expect(page.getByText('Rent paid', { exact: true })).toBeVisible();
			await expect(page.getByText('-$300.00').first()).toBeVisible();
			await page.reload();
			await button(page, 'Finances').click();
			await expect(page.getByText('Day 60 · $300.00', { exact: true })).toBeVisible();
			await page
				.getByRole('combobox', { name: 'Operation type', exact: true })
				.selectOption('rent');
			await button(page, 'Apply filters').click();
			await expect(
				page.locator('summary').filter({ hasText: 'Day 30 · Rent payment' })
			).toBeVisible();
			await page.getByRole('combobox', { name: 'Outlet', exact: true }).selectOption('business');
			await page.getByRole('combobox', { name: 'Operation type', exact: true }).selectOption('all');
			await button(page, 'Apply filters').click();
			await expect(
				page
					.locator('summary')
					.filter({ hasText: 'Personal withdrawal' })
					.locator('xpath=ancestor::tr[1]')
			).toContainText('-$0.01');
			await expect(
				page.locator('summary').filter({ hasText: 'Day 30 · Rent payment' })
			).toHaveCount(0);
			await page.goto('/ru?game=' + mode);
			await button(page, 'Финансы').press('Enter');
			await expect(page.getByRole('heading', { name: 'Финансовая сводка' })).toBeVisible();
			await expect(page.getByText('Деньги, запасы и история согласованы.')).toBeVisible();
			await fits(page);
			const saved = await game.refresh();
			await game.replaceSnapshot({
				...snapshot(saved),
				outlets: [
					{
						...saved.outlets[0],
						stock: saved.outlets[0].stock.map((row) =>
							row.productId === 'bread' ? { ...row, retailCents: row.retailCents + 1 } : row
						),
					},
				],
			});
			const verifySave = await damagedSaveActions[mode](page);
			const alerts = page.getByRole('main').getByRole('alert');
			await expect(alerts.filter({ hasText: 'Сохранение расходится с журналом.' })).toBeVisible();
			await button(page, 'Финансы').press('Enter');
			await expect(page.getByText('В прохождении обнаружены расхождения.')).toBeVisible();
			await expect(page.getByText('Фактически', { exact: true })).toBeVisible();
			await expect(page.getByText('Разница', { exact: true })).toBeVisible();
			await expect(alerts.filter({ hasText: 'Финансовые итоги скрыты.' })).toBeVisible();
			await verifySave();
			await expect(page.getByText('Текущие деньги и запасы', { exact: true })).toHaveCount(0);
			await expect(page.getByText('Итоги за всё прохождение', { exact: true })).toHaveCount(0);
			await expect(page.locator('summary').filter({ hasText: 'Оплата аренды' })).toBeVisible();
		}
	);
}

for (const mode of ['guest', 'account'] as const) {
	test(
		mode + ' automates the same product independently and opens the exact linked purchase',
		async ({ page, baseURL }) => {
			const game = await fixture(page, mode, baseURL);
			await page.goto(game.url);
			await expect(button(page, 'Automation')).toBeVisible();
			await game.qualifyForUpgrade(true);
			const initial = await game.refresh();
			expect(initial.rules).toEqual([]);
			await button(page, 'Automation').press('Enter');
			const outlet = page.getByRole('combobox', { name: 'Trading outlet' });
			const dialog = page.getByRole('dialog');
			const field = (name: string) => dialog.getByRole('textbox', { name, exact: true });
			const save = button(page, 'Save rule');
			const create = button(page, 'Create rule');
			await create.press('Enter');
			await expect(dialog).toBeFocused();
			await page.keyboard.press('Escape');
			await expect(create).toBeFocused();
			await create.press('Enter');
			await expect(dialog).toBeFocused();
			await page.mouse.click(1, 1);
			await expect(dialog).toBeVisible();
			await dialog.getByRole('combobox', { name: 'Product' }).selectOption('bread');
			await field('Stock threshold').fill('1501');
			await field('Order quantity').fill('5');
			await expect(save).toBeDisabled();
			await expect(dialog.getByText(/Enter a whole number/u)).toBeVisible();
			await field('Stock threshold').fill('1500');
			await field('Maximum unit price, USD').fill('0,99');
			await fits(page);
			await save.press('Enter');
			await expect(button(page, 'Disable · Bread')).toBeVisible();

			await outlet.selectOption('2');
			await expect(page.getByText(/No rules for this outlet/u)).toBeVisible();
			await create.press('Enter');
			await expect(dialog).toBeFocused();
			await field('Stock threshold').fill('30');
			await field('Order quantity').fill('100');
			await field('Order budget, USD').fill('99.99');
			await expect(dialog.getByText(/100 × \$1\.00 = \$100\.00/u)).toBeVisible();
			await save.press('Enter');
			await expect(button(page, 'Disable · Bread')).toBeVisible();
			await button(page, 'Edit rule · Bread').press('Enter');
			await expect(field('Order budget, USD')).toHaveValue('99.99');
			await field('Order budget, USD').fill('100.00');
			await save.press('Enter');
			await expect(dialog).toHaveCount(0);
			await expect(page.getByText('Rule saved.')).toBeVisible();
			const configured = await game.refresh();
			expect(configured).toMatchObject({
				day: initial.day,
				revision: initial.revision + 3,
				businessCents: initial.businessCents,
				rules: [
					{ ruleId: '1:bread', maxUnitCents: 99 },
					{ ruleId: '2:bread', maxBudgetCents: 10000 },
				],
			});
			expect(configured.outlets).toEqual(initial.outlets);

			await button(page, 'Next day').press('Enter');
			await expect(page.getByRole('heading', { name: 'Automatic purchases' })).toBeVisible();
			await expect(page.getByText(/Bread × 5 · Unit price exceeds the limit/u)).toBeVisible();
			await expect(page.getByText(/Bread × 100 · Purchased/u)).toBeVisible();
			await fits(page);
			const closed = await game.refresh();
			expect(closed.reports.at(-1)?.automation).toMatchObject({
				checked: 2,
				purchased: 1,
				skipped: 1,
				totalCents: 10000,
			});
			await page.reload();
			await button(page, 'Automation').press('Enter');
			await expect(outlet).toHaveValue('1');
			expect(await game.refresh()).toEqual(closed);
			await button(page, 'Execution history').press('Enter');
			const scope = page.getByRole('combobox', { name: 'History outlet' });
			const result = page.getByRole('combobox', { name: 'Result' });
			const entries = page.locator('summary');
			await expect(entries).toHaveCount(2);
			await result.selectOption('skipped');
			await expect(entries).toHaveCount(1);
			await expect(entries).toContainText('Unit price exceeds the limit');
			await scope.selectOption('2');
			await expect(page.getByText(/No checks match these filters/u)).toBeVisible();
			await result.selectOption('purchased');
			await expect(entries).toHaveCount(1);
			await expect(entries).toContainText('Bread · Purchased');
			await entries.press('Enter');
			await fits(page);
			await button(page, 'View purchase').press('Enter');
			const purchase = entries.filter({ hasText: 'Stock purchase · Automation · Bread' });
			await expect(purchase).toBeFocused();
			await expect(purchase.locator('xpath=ancestor::tr[1]')).toContainText('-$100.00');
			await expect(page.getByText('2:bread', { exact: true })).toBeVisible();
			await expect(page.getByRole('searchbox')).toHaveValue(/:-39$/u);
			await fits(page);
			await button(page, 'Automation').press('Enter');
			await outlet.selectOption('2');
			await button(page, 'Disable · Bread').press('Enter');
			await expect(button(page, 'Enable · Bread')).toBeVisible();
			await button(page, 'Next day').press('Enter');
			await expect(page.getByRole('heading', { name: 'Automatic purchases' })).toBeVisible();
			const second = await game.refresh();
			expect(second.reports.at(-1)?.automation).toMatchObject({
				checked: 1,
				purchased: 0,
				skipped: 1,
			});
			await page.goto('/ru?game=' + mode);
			await button(page, 'Автоматизация').press('Enter');
			await button(page, 'История срабатываний').press('Enter');
			await expect(entries).toHaveCount(3);
			await expect(entries.filter({ hasText: 'Цена выше лимита' })).toHaveCount(2);
			await expect(entries.filter({ hasText: 'Закупка выполнена' })).toHaveCount(1);
			await fits(page);
		}
	);
}

for (const mode of ['guest', 'account'] as const) {
	test(
		mode + ' explains adaptive orders from observed demand and resets without changing finance',
		async ({ page, baseURL }) => {
			const game = await fixture(page, mode, baseURL);
			await page.goto(game.url);
			const automation = button(page, 'Automation');
			const forecastTab = button(page, 'Demand forecast');
			const showForecast = async () => {
				await automation.press('Enter');
				await forecastTab.press('Enter');
				await page.getByRole('combobox', { name: 'Product', exact: true }).selectOption('bread');
			};
			const figure = (label: string) => {
				return page.getByText(label, { exact: true }).locator('..').locator('dd');
			};
			await showForecast();
			await expect(figure('Initial forecast')).toHaveText('12');
			await expect(figure('Current forecast')).toHaveText('12');
			await expect(figure('Observations this epoch')).toHaveText('0');
			await expect(figure('Order quantity')).toHaveText('36');

			const initial = await game.refresh();
			await button(page, 'Next day').press('Enter');
			await expect(page.getByRole('heading', { name: 'Day report 1' })).toBeVisible();
			const d1 = await game.refresh();
			expect(d1.businessCents).toBe(initial.businessCents);
			expect(d1.reports.at(-1)?.sold).toBe(0);
			await showForecast();
			await expect(figure('Current forecast')).toHaveText('12.4');
			await expect(figure('Observations this epoch')).toHaveText('1');
			await expect(figure('Order quantity')).toHaveText('38');
			expect(d1.outlets[0]).toEqual(initial.outlets[0]);
			const observation = page
				.locator('summary')
				.filter({ hasText: 'Day 1 · Forecast updated · 12 → 12.4' });
			await observation.press('Enter');
			await expect(
				observation.locator('..').getByText('Unmet demand', { exact: true }).locator('..')
			).toContainText('14');
			await fits(page);

			await button(page, 'Restocking rules').press('Enter');
			await button(page, 'Create rule').press('Enter');
			const modal = page.getByRole('dialog');
			const form = (name: string) => modal.getByRole('textbox', { name, exact: true });
			const purchaseMode = modal.getByRole('combobox', { name: 'Purchase mode' });
			const preview = (name: string) =>
				modal.getByText(name, { exact: true }).locator('xpath=following-sibling::dd[1]');
			await form('Stock threshold').fill('100');
			await form('Order quantity').fill('7');
			await purchaseMode.selectOption('adaptive');
			const coverage = form('Coverage days');
			await expect(coverage).toHaveValue('3');
			await coverage.fill('8');
			await expect(button(page, 'Save rule')).toBeDisabled();
			await coverage.fill('3');
			await expect(preview('Target stock')).toHaveText('38');
			await expect(preview('Recommended order')).toHaveText('38');
			await fits(page);
			await button(page, 'Save rule').press('Enter');
			await expect(button(page, 'Edit rule · Bread')).toBeVisible();

			await button(page, 'Next day').press('Enter');
			await expect(page.getByRole('heading', { name: 'Day report 2' })).toBeVisible();
			await expect(page.getByText(/Bread × 38 · Purchased/u)).toBeVisible();
			const d2 = await game.refresh();
			expect(d2.rules[0]).toMatchObject({ mode: 'adaptive', coverageDays: 3, quantity: 7 });
			expect(d2.reports.at(-1)?.automation?.totalCents).toBe(3800);
			expect(d2.outlets[0].stock[0]?.quantity).toBe(27);
			expect(d2.businessCents).toBe(d1.businessCents - 3800 + 11 * 125);

			await automation.press('Enter');
			await button(page, 'Edit rule · Bread').press('Enter');
			await expect(preview('Recommended order')).toHaveText('10');
			await form('Order budget, USD').fill('0.01');
			await button(page, 'Save rule').press('Enter');
			await expect(modal).toHaveCount(0);
			await button(page, 'Next day').press('Enter');
			await expect(page.getByRole('heading', { name: 'Day report 3' })).toBeVisible();
			await expect(page.getByText(/Bread × 10 · Order exceeds the budget/u)).toBeVisible();

			await automation.press('Enter');
			await button(page, 'Execution history').press('Enter');
			const receipt = page.locator('summary').filter({ hasText: /Day 2 · .*Bread · Purchased/u });
			await expect(receipt).toBeVisible();
			await receipt.press('Enter');
			await button(page, 'View purchase').press('Enter');
			const transaction = page
				.locator('summary')
				.filter({ hasText: 'Stock purchase · Automation · Bread' });
			await expect(transaction).toBeFocused();
			await expect(transaction.locator('xpath=ancestor::tr[1]')).toContainText('-$38.00');
			const operationId = await page.getByRole('searchbox').inputValue();
			expect(operationId).toMatch(/:-40$/u);

			await showForecast();
			await expect(figure('Current forecast')).toHaveText('11.496');
			const reset = button(page, 'Reset forecast');
			await reset.press('Enter');
			await expect(modal).toBeFocused();
			await page.keyboard.press('Escape');
			await expect(reset).toBeFocused();
			const before = await game.refresh();
			await reset.press('Enter');
			await confirmWithKeyboard(page, modal, 'Confirm reset');
			await expect(figure('Current forecast')).toHaveText('12');
			await expect(figure('Observations this epoch')).toHaveText('0');
			const after = await game.refresh();
			expect(after).toMatchObject({
				day: before.day,
				revision: before.revision + 1,
				businessCents: before.businessCents,
				personalCents: before.personalCents,
				outlets: before.outlets,
				rules: before.rules,
				reports: before.reports,
			});
			await page.reload();
			expect(await game.refresh()).toEqual(after);
			await showForecast();
			await expect(figure('Current forecast')).toHaveText('12');
			await expect(observation).toBeVisible();
			await automation.press('Enter');
			await button(page, 'Execution history').press('Enter');
			await receipt.press('Enter');
			await button(page, 'View purchase').press('Enter');
			await expect(transaction.locator('xpath=ancestor::tr[1]')).toContainText('-$38.00');
			await expect(page.getByRole('searchbox')).toHaveValue(operationId);
			await fits(page);

			await page.goto('/ru?game=' + mode);
			await button(page, 'Автоматизация').press('Enter');
			await button(page, 'Прогноз спроса').press('Enter');
			await expect(figure('Текущий прогноз')).toHaveText('12');
			await expect(
				page.locator('summary').filter({ hasText: 'День 1 · Прогноз обновлён · 12 → 12,4' })
			).toBeVisible();
			await fits(page);
		}
	);
}

async function updateAccountFixture(game: Game, state: object) {
	const { DATABASE_URL } = parseEnv(
		readFileSync(new URL('../../../infra/.env.local', import.meta.url), 'utf8')
	);
	const connection = new URL(DATABASE_URL ?? '');
	if (connection.hostname !== '127.0.0.1' || connection.username !== 'retail_runtime')
		throw new Error('Finance fixtures require the local runtime database');
	const { Client } = createRequire(new URL('../../api/package.json', import.meta.url))('pg') as {
		Client: new (options: { connectionString: string }) => {
			connect(): Promise<void>;
			query(text: string, values: unknown[]): Promise<{ rowCount: number }>;
			end(): Promise<void>;
		};
	};
	const database = new Client({ connectionString: connection.href });
	await database.connect();
	try {
		const result = await database.query(
			"update retail_tycoon.game set state=$1::jsonb where state->>'id'=$2 and state->>'revision'=$3",
			[JSON.stringify(state), game.id, String(game.revision)]
		);
		if (result.rowCount !== 1) throw Error('Finance fixture changed');
	} finally {
		await database.end();
	}
}

test('shows only campaign rent in overview, development and finances', async ({
	page,
	baseURL,
}) => {
	const game = await fixture(page, 'guest', baseURL);
	await page.goto(game.url);
	await game.advanceTo(360);
	const payment = page.getByText('Next rent payment', { exact: true });
	await expect(payment.locator('..')).toContainText('$300.00 · Day 360');
	await button(page, 'Development').press('Enter');
	await expect(payment.locator('..')).toContainText('$900.00 · Day 360');

	await game.advanceTo(361);
	await expect(payment.locator('..')).toContainText('No upcoming payment');
	await button(page, 'Development').press('Enter');
	await expect(payment.locator('..')).toContainText('No upcoming payment');
	await button(page, 'Finances').press('Enter');
	await expect(payment.locator('..')).toContainText('No upcoming payment');
	expect((await game.refresh()).outlets[0].rent.nextDay).toBe(390);

	await game.advanceTo(365);
	await button(page, 'Next day').press('Enter');
	await expect(page.getByRole('heading', { name: 'Campaign outcome' })).toBeVisible();
	await expect(button(page, 'Continue in free play')).toBeVisible();
	await button(page, 'Overview').press('Enter');
	await expect(payment.locator('..')).toContainText('No upcoming payment');
	expect((await game.refresh()).outlets[0].rent.nextDay).toBe(390);
});

for (const mode of ['guest', 'account'] as const) {
	test(
		mode + ' shows unpaid rent and preserves history after bankruptcy',
		async ({ page, baseURL }) => {
			const game = await fixture(page, mode, baseURL);
			await page.goto(game.url);
			const opening = await game.refresh();
			const {
				rentFromRevision,
				outlets: [{ rent, openedDay, ...outlet }],
				expansionCents,
				rules,
				forecastBasis,
				adaptFromRevision,
				forecasts,
				economyVersion,
				marketingCents,
				campaign,
				freePlay,
				opening: previous,
				reports,
				...legacy
			} = opening;
			await game.replaceSnapshot({
				...legacy,
				outlet,
				format: 2,
				businessCents: 20000,
				operations: [],
			});
			await game.refresh();
			await game.advanceTo(30);
			await expect(button(page, 'Next day')).toBeEnabled();
			await button(page, 'Next day').press('Enter');
			await expect(page.getByText('Rent unpaid', { exact: true })).toBeVisible();
			await expect(
				page.getByText('The campaign ended in bankruptcy.', { exact: true })
			).toBeVisible();
			await expect(button(page, 'Next day')).toHaveCount(0);
			await button(page, 'Overview').press('Enter');
			const payment = page.getByText('Next rent payment', { exact: true });
			await expect(payment.locator('..')).toContainText('No upcoming payment');
			await button(page, 'Development').press('Enter');
			await expect(payment.locator('..')).toContainText('No upcoming payment');
			await page.reload();
			await button(page, 'Finances').click();
			await expect(
				page.getByRole('status').filter({ hasText: 'Verified from the recorded opening balance.' })
			).toBeVisible();
			await page
				.getByRole('combobox', { name: 'Operation type', exact: true })
				.selectOption('unpaid');
			await button(page, 'Apply filters').click();
			await page.locator('summary').filter({ hasText: 'Day 30 · Unpaid rent' }).click();
			await expect(
				page.getByText('Cash was below the amount due. No payment was made.')
			).toBeVisible();
			await fits(page);
		}
	);
}
