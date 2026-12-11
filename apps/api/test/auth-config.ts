import { randomBytes } from 'node:crypto';

import { loadAuthConfig } from '../src/modules/auth/auth-config.js';

export const testAuth = loadAuthConfig({
	WEB_ORIGIN: 'http://127.0.0.1:3100',
	AUTH_SECRET: randomBytes(32).toString('hex'),
	AUTH_BFF_SECRET: randomBytes(32).toString('hex'),
});
