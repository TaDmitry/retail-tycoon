import assert from 'node:assert/strict';

import { expect, test } from '@playwright/test';

const copy = {
	en: {
		nav: 'Main navigation',
		signIn: 'Sign in',
		register: 'Register',
		title: 'Page not found',
		home: 'Back to Market Street',
		play: 'Play',
	},
	ru: {
		nav: 'Основная навигация',
		signIn: 'Войти',
		register: 'Регистрация',
		title: 'Страница не найдена',
		home: 'На Торговую улицу',
		play: 'Играть',
	},
} as const;

test.beforeEach(async ({ page }) => {
	await page.route('**/api/auth/session', (route) => route.fulfill({ json: { user: null } }));
});

test('keeps language and account controls on one line in both landing locales', async ({
	page,
}) => {
	for (const locale of ['en', 'ru'] as const) {
		const labels = copy[locale];
		await page.goto('/' + locale);
		const nav = page.getByRole('navigation', { name: labels.nav });
		const controls = [
			nav.getByRole('link', { name: 'English', exact: true }),
			nav.getByRole('link', { name: 'Русский', exact: true }),
			nav.getByRole('button', { name: labels.signIn, exact: true }),
			nav.getByRole('button', { name: labels.register, exact: true }),
		] as const;
		await expect(controls[3]).toBeVisible();
		const boxes = await Promise.all(
			controls.map(async (control) => {
				const bounds = await control.boundingBox();
				assert(bounds);
				return bounds;
			})
		);
		const tops = boxes.map(({ y }) => y);
		expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
		expect(boxes.every(({ height }) => height >= 44)).toBe(true);
		const view = await page.evaluate(() => ({
			viewport: window.innerWidth,
			content: document.documentElement.scrollWidth,
		}));
		expect(view.content).toBe(view.viewport);
	}
});

test('returns real, localized 404 pages with the same favicon as the landing', async ({
	page,
	baseURL,
}) => {
	assert(baseURL);
	for (const locale of ['en', 'ru'] as const) {
		const labels = copy[locale];
		const response = await page.goto('/' + locale + '/missing-landing-route/child');
		expect(response?.status()).toBe(404);
		await expect(page.locator('html')).toHaveAttribute('lang', locale);
		await expect(page.getByRole('heading', { name: labels.title, exact: true })).toBeVisible();

		const icon = page.locator('head link[rel="icon"][type="image/svg+xml"]');
		const href = await icon.getAttribute('href');
		assert(href);
		const image = await page.request.get(new URL(href, baseURL).href);
		expect(image.status()).toBe(200);
		expect(image.headers()['content-type']).toContain('image/svg+xml');

		await page.getByRole('link', { name: labels.home, exact: true }).click();
		await expect(page).toHaveURL(new URL('/' + locale, baseURL).href);
		await expect(page.getByRole('button', { name: labels.play, exact: true })).toBeEnabled();
		await expect(icon).toHaveAttribute('href', href);
	}
});
