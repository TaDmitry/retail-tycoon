import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:3100';

export default defineConfig({
	testDir: './e2e',
	forbidOnly: Boolean(process.env.CI),
	use: { baseURL, trace: 'retain-on-failure' },
	projects: [
		{ name: 'desktop', use: { ...devices['Desktop Chrome'] } },
		{
			name: 'mobile-320',
			use: {
				...devices['Pixel 7'],
				viewport: { width: 320, height: 720 },
				reducedMotion: 'reduce',
			},
		},
	],
	webServer: {
		command: 'pnpm start',
		url: baseURL,
		reuseExistingServer: false,
	},
});
