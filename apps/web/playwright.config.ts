import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

import { defineConfig, devices } from '@playwright/test';

const webPort = 33100;
const apiPort = 34100;
const baseURL = 'http://127.0.0.1:' + String(webPort);
const bridgeSecret = randomBytes(32).toString('hex');
const webEnv = { WEB_ORIGIN: baseURL, API_PORT: String(apiPort), AUTH_BFF_SECRET: bridgeSecret };
const databaseURL = parseEnv(
	readFileSync(new URL('../../infra/.env.local', import.meta.url), 'utf8')
).DATABASE_URL;
if (!databaseURL) throw new Error('Configure infra/.env.local before running production E2E');

export default defineConfig({
	testDir: './e2e',
	forbidOnly: Boolean(process.env.CI),
	use: { baseURL, trace: { mode: 'retain-on-failure', sources: false } },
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
	webServer: [
		{
			command: 'pnpm start',
			cwd: '../api',
			url: 'http://127.0.0.1:' + String(apiPort) + '/health/ready',
			reuseExistingServer: false,
			env: {
				...webEnv,
				AUTH_SECRET: randomBytes(32).toString('hex'),
				DATABASE_URL: databaseURL,
			},
		},
		{
			command: 'pnpm exec next start --hostname 127.0.0.1 --port ' + String(webPort),
			url: baseURL,
			reuseExistingServer: false,
			env: webEnv,
		},
	],
});
