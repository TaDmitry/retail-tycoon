import { expect, test } from '@playwright/test';

test('opens the empty save preview and reports that the game is unavailable', async ({ page }) => {
	await page.goto('/en?landing=empty');
	await expect(page.getByText('Development preview')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Continue game' })).toHaveCount(0);
	await page.getByText('Account', { exact: true }).press('Enter');
	await expect(
		page.getByText('Account management will be available', { exact: false })
	).toBeVisible();

	await page.getByRole('button', { name: 'Play' }).click();
	await expect(page.getByRole('status')).toContainText('The game is still in development');
	await expect(page).toHaveURL(/\/en\?landing=empty$/u);
});

test('keeps the saved preview after cancel and after an unavailable replacement', async ({
	page,
}) => {
	await page.goto('/en?landing=saved');
	await page.getByRole('link', { name: 'Русский' }).click();
	await expect(page).toHaveURL(/\/ru\?landing=saved$/u);
	await expect(page.getByText('Предпросмотр для разработки')).toBeVisible();
	await page.evaluate(() => {
		document.documentElement.style.fontSize = '200%';
	});

	const trigger = page.getByRole('button', { name: 'Начать новую игру' });
	const keepPlaying = page.getByRole('button', { name: 'Продолжить игру' });
	await trigger.press('Enter');
	const dialog = page.getByRole('dialog', { name: 'Начать новую игру?' });
	await expect(dialog).toBeFocused();
	await expect(dialog).toContainText('безвозвратно удалит');
	await page.keyboard.press('Tab');
	const cancel = dialog.getByRole('button', { name: 'Отмена' });
	await expect(cancel).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(trigger).toBeFocused();
	await expect(keepPlaying).toBeVisible();

	await trigger.click();
	await dialog.getByRole('button', { name: 'Удалить прогресс и начать заново' }).click();
	await expect(page.getByRole('status')).toContainText('Ваш прогресс не изменился');
	await expect(keepPlaying).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
		await page.evaluate(() => document.documentElement.clientWidth)
	);
});

test('shows distinct pending states without offering game actions', async ({ page }) => {
	for (const [scenario, message] of [
		['checking-viewer', 'Проверяем ваш аккаунт…'],
		['checking-save', 'Проверяем наличие сохранения…'],
	] as const) {
		await page.goto('/ru?landing=' + scenario);
		await expect(page.getByRole('status')).toHaveText(message);
		await expect(page.getByRole('button', { name: 'Подождите' })).toBeDisabled();
		await expect(page.getByRole('button', { name: 'Играть' })).toHaveCount(0);
	}
});

test('retries both errors without turning an unknown save slot into an empty one', async ({
	page,
}) => {
	for (const [scenario, message] of [
		['viewer-error', 'We couldn’t check your account.'],
		['save-error', 'We couldn’t check for a saved game.'],
	] as const) {
		await page.goto('/en?landing=' + scenario);
		await expect(page.getByRole('status')).toHaveText(message);
		const retry = page.getByRole('button', { name: 'Try again' });
		await retry.press('Enter');
		await expect(page.getByRole('status')).toHaveText('Checking your account…');
		await expect(page.getByRole('status')).toHaveText(message);
		await expect(retry).toBeFocused();
		await expect(page.getByRole('button', { name: 'Play' })).toHaveCount(0);
	}
});
