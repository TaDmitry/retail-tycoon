import { expect, type Page, test } from '@playwright/test';

import { iterationFixture as fixture } from './iteration-fixture';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function batch(page: Page) {
	await button(page, 'Run several days').press('Enter');
	const dialog = page.getByRole('dialog', { name: 'Run several days' });
	await expect(dialog).toBeFocused();
	await dialog.getByRole('combobox', { name: 'Period' }).selectOption('7');
	await dialog.getByRole('button', { name: 'Confirm batch', exact: true }).press('Enter');
}

async function interruptThirdDay(page: Page, mode: 'guest' | 'account') {
	if (mode === 'account') {
		let steps = 0;
		await page.route('**/api/v1/game/advance-step', async (route) => {
			if (++steps === 3)
				await route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
			else await route.continue();
		});
	} else {
		await page.evaluate(() => {
			const set = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem')?.value as (
				this: Storage,
				key: string,
				value: string
			) => void;
			let failed = false;
			Storage.prototype.setItem = function (key, value) {
				if (!failed && key === 'retail.guest' && (JSON.parse(value) as { day: number }).day === 4) {
					failed = true;
					throw new DOMException('Synthetic interrupted write', 'QuotaExceededError');
				}
				set.call(this, key, value);
			};
		});
	}
}

async function loseTerminalReceipt(page: Page, mode: 'guest' | 'account') {
	if (mode === 'account') {
		let lost = false;
		await page.route('**/api/v1/game/advance-step', async (route) => {
			const body = route.request().postDataJSON() as { day: number };
			if (body.day !== 365 || lost) {
				await route.continue();
				return;
			}
			lost = true;
			const committed = await route.fetch();
			if (!committed.ok()) {
				await route.fulfill({ response: committed });
				return;
			}
			await route.abort('failed');
		});
	} else {
		await page.evaluate(() => {
			const set = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem')?.value as (
				this: Storage,
				key: string,
				value: string
			) => void;
			Storage.prototype.setItem = function (key, value) {
				if (
					key === 'retail.bulk.v1.guest' &&
					(JSON.parse(value) as { receipts: { day: number }[] }).receipts.some(
						(receipt) => receipt.day === 365
					)
				)
					throw new DOMException('Synthetic interrupted batch cursor', 'QuotaExceededError');
				set.call(this, key, value);
			};
		});
	}
}

for (const mode of ['guest', 'account'] as const) {
	test(
		mode + ' resumes a partially committed batch without re-running the first two days',
		async ({ page, baseURL }) => {
			const seeded = await fixture(page, mode, baseURL);
			await interruptThirdDay(page, mode);
			await batch(page);
			await expect(button(page, 'Resume remaining days')).toBeVisible();
			const paused = await seeded.read();
			expect(paused).toMatchObject({ day: 3, revision: 3 });
			expect(paused.reports.map(({ day }) => day)).toEqual([1, 2]);
			await page.reload();
			await button(page, 'Resume remaining days').press('Enter');
			await expect(button(page, 'Resume remaining days')).toHaveCount(0);
			await expect(page.getByText('Day 8 of 365', { exact: true })).toBeVisible();
			await expect(page.getByText('Completed days · 7 / 7', { exact: true })).toBeVisible();
			const completed = await seeded.read();
			expect(completed.reports).toHaveLength(7);
			expect(completed.reports.slice(0, 2)).toEqual(paused.reports);
			expect(completed.revision).toBe(8);
		}
	);

	test(
		mode + ' retrieves a lost terminal receipt and free play preserves the recorded campaign',
		async ({ page, baseURL }) => {
			const seeded = await fixture(page, mode, baseURL, 362);
			await loseTerminalReceipt(page, mode);
			await batch(page);
			await expect(button(page, 'Resume remaining days')).toBeVisible();
			const committed = await seeded.read();
			expect(committed).toMatchObject({ status: 'complete', day: 365 });
			await page.reload();
			await button(page, 'Resume remaining days').press('Enter');
			await expect(button(page, 'Resume remaining days')).toHaveCount(0);
			await expect(page.getByText('Completed days · 4 / 7', { exact: true })).toBeVisible();
			await expect(page.getByRole('heading', { name: 'Campaign outcome' })).toBeVisible();
			await expect(page.getByText('Campaign goal not achieved', { exact: true })).toBeVisible();
			await expect(button(page, 'Next day')).toHaveCount(0);
			const finished = await seeded.read();
			expect(finished).toMatchObject({
				status: 'complete',
				day: 365,
				freePlay: false,
				campaign: { result: 'lost', day: 365, capitalCents: 640000 },
			});
			expect(finished.reports).toHaveLength(365);
			expect(finished).toEqual(committed);
			await button(page, 'Continue in free play').press('Enter');
			await expect(page.getByText('Free play · Day 366', { exact: true })).toBeVisible();
			await button(page, 'Next day').press('Enter');
			await expect(page.getByRole('heading', { name: 'Day report 366' })).toBeVisible();
			const continued = await seeded.read();
			expect(continued).toMatchObject({ status: 'active', day: 367, freePlay: true });
			expect(continued.campaign).toEqual(finished.campaign);
			await page.reload();
			await expect(page.getByText('Free play · Day 367', { exact: true })).toBeVisible();
			expect((await seeded.read()).campaign).toEqual(finished.campaign);
		}
	);
}
