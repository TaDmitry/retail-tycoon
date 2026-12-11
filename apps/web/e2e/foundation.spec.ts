import { expect, test } from '@playwright/test';

test('switches language and opens the foundation details with the keyboard', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	page.on('console', (message) => {
		if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text());
	});
	page.on('response', (response) => {
		if (response.status() >= 500) errors.push(response.url() + ' ' + String(response.status()));
	});

	const response = await page.goto('/en');
	expect(response?.ok()).toBe(true);
	await expect(page).toHaveTitle('From Kiosk to Retail Chain');
	await expect(page.locator('html')).toHaveAttribute('lang', 'en');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('From Kiosk to Retail Chain');

	const russian = page.getByRole('link', { name: 'Русский' });
	await page.keyboard.press('Tab');
	await expect(page.getByRole('link', { name: 'English' })).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(russian).toBeFocused();
	await expect(russian).toHaveCSS('outline-style', 'solid');
	await page.keyboard.press('Enter');

	await expect(page).toHaveURL(/\/ru$/u);
	await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('От ларька до торговой сети');
	await expect(page.getByRole('link', { name: 'Русский' })).toHaveAttribute('aria-current', 'page');

	const trigger = page.getByRole('button', { name: 'Что входит в основу' });
	await trigger.press('Enter');
	const dialog = page.getByRole('dialog', { name: 'Что входит в основу' });
	await expect(dialog).toBeVisible();
	await expect(dialog).toBeFocused();
	expect(
		await dialog.evaluate((element) => {
			const { left, right } = element.getBoundingClientRect();
			return left >= 0 && right <= window.innerWidth;
		})
	).toBe(true);
	const close = dialog.getByRole('button', { name: 'Закрыть' });
	await page.keyboard.press('Tab');
	await expect(close).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(close).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(trigger).toBeFocused();
	await trigger.click();
	await close.click();
	await expect(dialog).toHaveCount(0);
	await expect(trigger).toBeFocused();
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
		await page.evaluate(() => window.innerWidth)
	);
	await page.evaluate(() => {
		document.documentElement.style.fontSize = '200%';
	});
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
		await page.evaluate(() => window.innerWidth)
	);
	await page.getByRole('link', { name: 'English' }).click();
	await expect(page).toHaveTitle('From Kiosk to Retail Chain');
	expect(errors).toEqual([]);
});

test('returns a localized route from the root and rejects an unknown locale', async ({
	request,
}) => {
	const root = await request.get('/', { headers: { 'Accept-Language': 'ru' } });
	expect(root.ok()).toBe(true);
	expect(new URL(root.url()).pathname).toBe('/ru');
	const missing = await request.get('/unknown');
	expect(missing.status()).toBe(404);
});
