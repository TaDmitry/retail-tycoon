import assert from 'node:assert/strict';

import { expect, type Locator, type Page, test } from '@playwright/test';

import { iterationFixture } from './iteration-fixture';

async function openHelp(page: Page, trigger: Locator, touch: boolean) {
	if (touch) await trigger.tap();
	else await trigger.focus();
	const tip = page.getByRole('tooltip');
	await expect(tip).toBeVisible();
	return tip;
}
async function brokenWords(offer: Locator) {
	return offer.locator('dt').evaluateAll((labels) =>
		labels.flatMap((label) => {
			const words: string[] = [];
			const cursor = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
			while (cursor.nextNode()) {
				const text = cursor.currentNode;
				for (const match of (text.textContent ?? '').matchAll(/[\p{L}]{5,}/gu)) {
					const range = document.createRange();
					range.setStart(text, match.index);
					range.setEnd(text, match.index + match[0].length);
					if (range.getClientRects().length > 1) words.push(match[0]);
				}
			}
			return words;
		})
	);
}

test('keeps Russian campaign terms whole and exposes the same help to keyboard and touch', async ({
	page,
	baseURL,
}, testInfo) => {
	await iterationFixture(page, 'guest', baseURL, 8, { economyVersion: 3 });
	await page.goto('/ru?game=guest');
	await page.getByRole('button', { name: 'Маркетинг', exact: true }).press('Enter');
	const campaign = page.getByRole('region', { name: 'Варианты рекламы', exact: true });
	await expect(campaign.getByRole('heading', { level: 4 })).toHaveCount(4);
	expect(await brokenWords(campaign)).toEqual([]);
	const trigger = page.getByRole('button', {
		name: 'Ожидаемое изменение посещаемости',
		exact: true,
	});
	await expect(trigger).toBeVisible();
	const hit = await trigger.boundingBox();
	assert(hit);
	expect(hit.width).toBeGreaterThanOrEqual(44);
	expect(hit.height).toBeGreaterThanOrEqual(44);
	const icon = trigger.locator('svg');
	await expect(icon).toHaveAttribute('viewBox', '0 0 24 24');
	const contained = await icon.evaluate((shape) => {
		if (!(shape instanceof SVGSVGElement)) return false;
		const { x, y, width, height } = shape.getBBox();
		return x >= 0 && y >= 0 && x + width <= 24 && y + height <= 24;
	});
	expect(contained).toBe(true);
	const tip = await openHelp(page, trigger, Boolean(testInfo.project.use.hasTouch));
	const tipBox = await tip.boundingBox();
	const viewport = page.viewportSize();
	assert(tipBox && viewport);
	expect(tipBox.x).toBeGreaterThanOrEqual(-1);
	expect(tipBox.y).toBeGreaterThanOrEqual(-1);
	expect(tipBox.x + tipBox.width).toBeLessThanOrEqual(viewport.width + 1);
	expect(tipBox.y + tipBox.height).toBeLessThanOrEqual(viewport.height + 1);
	await page.keyboard.press('Escape');
	await expect(tip).toHaveCount(0);
	await expect(trigger).toBeFocused();
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= document.documentElement.clientWidth
		)
	).toBe(true);
});
