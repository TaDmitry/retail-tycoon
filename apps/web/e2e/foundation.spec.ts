import { expect, test } from '@playwright/test';

test('switches language and opens the play dialog with the keyboard', async ({ page }) => {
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
	await expect(page).toHaveTitle('Retail Tycoon');
	await expect(page.locator('html')).toHaveAttribute('lang', 'en');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Retail Tycoon');

	const russian = page.getByRole('link', { name: 'Русский' });
	await page.keyboard.press('Tab');
	await expect(page.getByRole('link', { name: 'English' })).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(russian).toBeFocused();
	await expect(russian).toHaveCSS('outline-style', 'solid');
	await page.keyboard.press('Enter');

	await expect(page).toHaveURL(/\/ru$/u);
	await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
	await expect(page.getByRole('link', { name: 'Русский' })).toHaveAttribute('aria-current', 'page');
	await expect(page.getByRole('main')).toContainText('Управляйте ларьком');

	const trigger = page.getByRole('button', { name: 'Играть', exact: true });
	await trigger.press('Enter');
	const dialog = page.getByRole('dialog', { name: 'Как хотите играть?' });
	await expect(dialog).toBeVisible();
	await expect(dialog).toBeFocused();
	await expect(dialog).toContainText('может пропасть после закрытия вкладки');
	await expect(dialog).toContainText('Для постоянного сохранения нужен аккаунт');
	const close = dialog.getByRole('button', { name: 'Закрыть' });
	await page.keyboard.press('Shift+Tab');
	await expect(close).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(dialog.getByRole('button', { name: 'Играть без аккаунта' })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(dialog.getByRole('status')).toHaveText('Гостевая игра пока недоступна.');
	await expect(page).toHaveURL(/\/ru$/u);
	await page.keyboard.press('Tab');
	await expect(dialog.getByRole('button', { name: 'Войти' })).toBeFocused();
	await page.keyboard.press('Enter');
	const signIn = page.getByRole('dialog', { name: 'Войти' });
	await expect(signIn.getByLabel(/^Пароль\*?$/u)).toHaveAccessibleName('Пароль');
	await page.keyboard.press('Escape');
	await expect(signIn).toHaveCount(0);
	await expect(trigger).toBeFocused();

	await page.evaluate(() => {
		document.documentElement.style.fontSize = '200%';
	});
	await trigger.click();
	await expect(dialog).toBeVisible();
	await expect(dialog).toBeFocused();
	expect(
		await dialog.getByRole('heading').evaluate((heading) => {
			const frame = heading.closest('[role="dialog"]')?.getBoundingClientRect();
			return frame !== undefined && heading.getBoundingClientRect().top >= frame.top;
		})
	).toBe(true);
	expect(
		await dialog.evaluate((element) => {
			const { left, right } = element.getBoundingClientRect();
			return (
				left >= 0 &&
				right <= document.documentElement.clientWidth &&
				element.scrollWidth <= element.clientWidth
			);
		})
	).toBe(true);
	await close.click();
	await expect(dialog).toHaveCount(0);
	await expect(trigger).toBeFocused();
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
		await page.evaluate(() => document.documentElement.clientWidth)
	);
	await page.getByRole('link', { name: 'English' }).click();
	await expect(page.locator('html')).toHaveAttribute('lang', 'en');
	await expect(page.getByRole('main')).toContainText('Run a kiosk');
	expect(errors).toEqual([]);
});

test('offers guest play in English without creating progress before the session integration', async ({
	page,
}) => {
	await page.goto('/en');
	const existingStorage = await page.evaluate(() => ({
		session: Object.entries(sessionStorage),
		local: Object.entries(localStorage),
	}));
	const trigger = page.getByRole('button', { name: 'Play', exact: true });
	await trigger.click();
	const dialog = page.getByRole('dialog', { name: 'How would you like to play?' });
	await expect(dialog).toContainText('Guest progress is temporary');
	await expect(dialog).toContainText('An account is required for a permanent save');
	await dialog.getByRole('button', { name: 'Play without an account' }).click();
	await expect(dialog.getByRole('status')).toHaveText('Guest play is not available yet.');
	await expect(page).toHaveURL(/\/en$/u);

	await dialog.getByRole('button', { name: 'Close' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(trigger).toBeFocused();
	expect(
		await page.evaluate(() => ({
			session: Object.entries(sessionStorage),
			local: Object.entries(localStorage),
		}))
	).toEqual(existingStorage);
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

test('keeps production in the guest scenario when given a development preview URL', async ({
	page,
}) => {
	await page.goto('/en?landing=saved');
	await expect(page.getByText('Development preview')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Continue game' })).toHaveCount(0);

	const navigation = page.getByRole('navigation', { name: 'Main navigation' });
	for (const label of ['Sign in', 'Register']) {
		const trigger = navigation.getByRole('button', { name: label });
		await trigger.click();
		const dialog = page.getByRole('dialog', { name: label });
		await expect(dialog.getByRole('textbox', { name: 'Email' })).toBeVisible();
		await dialog.getByRole('button', { name: 'Close' }).click();
		await expect(trigger).toBeFocused();
	}
});
