import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:3100';
const preview = process.env.LANDING_PREVIEW === '1';
const previewSpecs = '**/landing-preview.spec.ts';

export default defineConfig({
	testDir: './e2e',
	...(preview ? { testMatch: previewSpecs } : { testIgnore: previewSpecs }),
	forbidOnly: Boolean(process.env.CI),
	use: { baseURL, trace: 'retain-on-failure' },
	projects: [
		{ name: 'desktop', use: { ...devices['Desktop Chrome'] } },
		{
			name: 'mobile-300',
			use: {
				...devices['Pixel 7'],
				viewport: { width: 300, height: 720 },
				reducedMotion: 'reduce',
			},
		},
	],
	webServer: {
		command: preview ? 'pnpm dev' : 'pnpm start',
		url: baseURL,
		reuseExistingServer: false,
	},
});
