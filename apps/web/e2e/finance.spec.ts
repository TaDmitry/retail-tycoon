import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseEnv } from 'node:util';

import { expect, type Page, test } from '@playwright/test';
import {
	createGame,
	decodeGuest,
	encodeGuest,
	type Entry,
	execute,
	type Game,
	type Intent,
	pack,
	snapshot,
} from '@retail-tycoon/game-core';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const slot = 'retail.guest';
const seed = '00000000-0000-4000-8000-000000000001';

async function fixture(page: Page, mode: 'account' | 'guest', baseURL: string | undefined) {
	if (!baseURL) throw Error('Missing base URL');
	const entries: Entry[] = [];
	const guest = mode === 'guest';
	let game = createGame(randomUUID(), seed);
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
		const registration = await page.request.post('/api/auth/register', {
			headers,
			data: { email: randomUUID() + '@example.test', password: 'finance-only-test-password' },
		});
		expect(registration.status()).toBe(201);
		const creation = await page.request.post(api, { headers, data: { kind: 'start' } });
		expect(creation.status()).toBe(201);
		game = ((await creation.json()) as { game: Game }).game;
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
			while (game.day < day) {
				const intent: Intent = { kind: 'advance', day: game.day };
				const cmd = {
					...intent,
					gameId: game.id,
					revision: game.revision,
					commandId: randomUUID(),
					outletId: game.outlet.id,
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
				page.locator('summary').filter({ hasText: 'Personal withdrawal · -$0.01' })
			).toBeVisible();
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
				outlet: {
					...saved.outlet,
					stock: saved.outlet.stock.map((row) =>
						row.productId === 'bread' ? { ...row, retailCents: row.retailCents + 1 } : row
					),
				},
			});
			await page.reload();
			await button(page, 'Следующий день').click();
			await expect(page.getByRole('main').getByRole('alert')).toContainText(
				'Сохранение расходится с журналом.'
			);
			await button(page, 'Финансы').press('Enter');
			await expect(page.getByText('В прохождении обнаружены расхождения.')).toBeVisible();
			await expect(page.getByText('Фактически', { exact: true })).toBeVisible();
			await expect(page.getByText('Разница', { exact: true })).toBeVisible();
			await expect(page.getByRole('main').getByRole('alert')).toContainText(
				'Финансовые итоги скрыты.'
			);
			await expect(page.getByText('Текущие деньги и запасы', { exact: true })).toHaveCount(0);
			await expect(page.getByText('Итоги за всё прохождение', { exact: true })).toHaveCount(0);
			await expect(page.locator('summary').filter({ hasText: 'Оплата аренды' })).toBeVisible();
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

for (const mode of ['guest', 'account'] as const) {
	test(
		mode + ' shows unpaid rent and preserves history after bankruptcy',
		async ({ page, baseURL }) => {
			const game = await fixture(page, mode, baseURL);
			await page.goto(game.url);
			const opening = await game.refresh();
			const {
				rentFromRevision,
				outlet: { rent, ...outlet },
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
			await page.reload();
			await button(page, 'Finances').click();
			await expect(
				page.getByText('Verified from the recorded opening balance.', { exact: false })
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
