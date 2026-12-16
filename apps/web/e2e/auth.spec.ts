import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

test('registers in Russian, restores play intent, signs out and signs in again from home', async ({
	page,
	context,
}) => {
	const email = randomUUID() + '@example.test';
	const password = 'a-sufficiently-long-test-password';

	await page.goto('/ru');
	const play = page.getByRole('button', { name: 'Играть', exact: true });
	await play.press('Enter');
	const choices = page.getByRole('dialog', { name: 'Как хотите играть?' });
	await expect(choices).toBeFocused();
	await choices.getByRole('button', { name: 'Регистрация' }).press('Enter');

	const registration = page.getByRole('dialog', { name: 'Регистрация' });
	await expect(registration).toBeVisible();
	await expect(page.locator('main')).toHaveAttribute('inert', '');
	await expect(registration.getByRole('heading')).toBeVisible();
	await page.keyboard.press('Tab');
	const emailInput = registration.getByRole('textbox', { name: 'Электронная почта' });
	await expect(emailInput).toBeFocused();
	await registration.getByRole('button', { name: 'Регистрация' }).press('Enter');
	await expect(emailInput).toBeFocused();
	await expect(emailInput).toHaveAccessibleDescription(
		'Введите корректный адрес электронной почты.'
	);

	await emailInput.fill(email);
	await page.mouse.click(2, 2);
	await expect(emailInput).toHaveValue(email);
	const passwordInput = registration.getByLabel(/^Пароль\*?$/u);
	await expect(passwordInput).toHaveAccessibleName('Пароль');
	await passwordInput.fill(password);
	await page.evaluate(() => {
		document.documentElement.style.fontSize = '200%';
	});
	await registration.getByRole('button', { name: 'Регистрация' }).press('Enter');
	await expect(registration).toHaveCount(0);
	await expect(play).toBeVisible();
	await expect(play).toBeFocused();
	await expect(page).toHaveURL(/\/ru$/u);
	await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
	await expect(page.getByRole('button', { name: 'Продолжить игру' })).toHaveCount(0);
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
		await page.evaluate(() => document.documentElement.clientWidth)
	);
	await page.evaluate(() => {
		document.documentElement.style.fontSize = '';
	});

	const cookie = (await context.cookies()).find(
		({ name }) => name === 'retail-local.session_token'
	);
	expect(cookie).toMatchObject({ httpOnly: true, secure: false, sameSite: 'Lax', path: '/' });
	const accountResponse = await page.request.get('/api/auth/account');
	expect(accountResponse.ok()).toBe(true);
	expect(await accountResponse.json()).toEqual({ user: { email, emailVerified: false } });
	const crossOrigin = await page.request.post('/api/auth/logout', {
		data: {},
		headers: { Origin: 'https://other.example.test' },
	});
	expect(crossOrigin.status()).toBe(403);

	await play.click();
	await expect(page.getByText('День 1 из 365')).toBeVisible();
	const saved = (await (await page.request.get('/api/v1/game')).json()) as unknown;
	await page.getByRole('link', { name: 'На главную' }).click();
	await expect(page).toHaveURL(/\/ru$/u);
	await page.reload();
	const account = page.getByText('Аккаунт', { exact: true });
	await account.press('Enter');
	await expect(page.getByText(email, { exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Выйти' }).press('Enter');
	const homeLogin = page.getByRole('button', { name: 'Войти', exact: true });
	await expect(homeLogin).toBeFocused();
	expect((await page.request.get('/api/auth/account')).status()).toBe(401);

	await page.getByRole('link', { name: 'English' }).click();
	await page.getByRole('button', { name: 'Sign in', exact: true }).click();
	const login = page.getByRole('dialog', { name: 'Sign in' });
	await login.getByRole('textbox', { name: 'Email' }).fill(email);
	await page.mouse.click(2, 2);
	await expect(login.getByRole('textbox', { name: 'Email' })).toHaveValue(email);
	await login.getByLabel(/^Password\*?$/u).fill('incorrect');
	await login.getByRole('button', { name: 'Sign in' }).click();
	await expect(login.getByRole('alert')).toHaveText('The email or password is incorrect.');
	await expect(login.getByRole('textbox', { name: 'Email' })).toHaveValue(email);
	await login.getByLabel(/^Password\*?$/u).fill(password);
	await login.getByRole('button', { name: 'Sign in' }).click();
	await expect(login).toHaveCount(0);
	await expect(page.getByText('Account', { exact: true })).toBeFocused();
	await expect(page.getByRole('button', { name: 'Continue game' })).toBeVisible();
	expect(await (await page.request.get('/api/v1/game')).json()).toEqual(saved);
	await expect(page).toHaveURL(/\/en$/u);
});

test('keeps account forms and guest play available after a session failure', async ({ page }) => {
	const routePattern = '**/api/auth/session';
	const retry = Promise.withResolvers<undefined>();
	let checks = 0;
	await page.route(routePattern, async (route) => {
		checks += 1;
		if (checks === 1)
			await route.fulfill({ status: 503, json: { code: 'INFRASTRUCTURE_UNAVAILABLE' } });
		else {
			await retry.promise;
			await route.continue();
		}
	});
	await page.goto('/en');
	await expect(page.getByRole('status')).toHaveText('We couldn’t check your account.');
	await expect(page.getByRole('button', { name: 'Play', exact: true })).toHaveCount(0);
	const navigation = page.getByRole('navigation', { name: 'Main navigation' });
	for (const name of ['Sign in', 'Register']) {
		const trigger = navigation.getByRole('button', { name, exact: true });
		await trigger.press('Enter');
		await expect(page.getByRole('dialog', { name })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(trigger).toBeFocused();
	}
	await page.getByRole('button', { name: 'Play without an account' }).press('Enter');
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByRole('button', { name: 'Play without an account' })).toBeVisible();
	await expect(dialog).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	try {
		await page.getByRole('button', { name: 'Try again' }).press('Enter');
		await expect(page.getByRole('status')).toHaveText('Checking your account…');
		await expect(page.getByRole('button', { name: 'Please wait' })).toBeFocused();
	} finally {
		retry.resolve(undefined);
	}
	await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeFocused();
	expect(checks).toBe(2);
});
