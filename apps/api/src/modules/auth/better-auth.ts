import { Algorithm, hash, verify } from '@node-rs/argon2';
import { betterAuth } from 'better-auth';

import type { Database } from '../../platform/database/database.js';
import { type AuthConfig, sessionCookieName } from './auth-config.js';

export const NATIVE_PATH = '/internal/native-auth';

export function createCredentialAuth(db: Database, config: AuthConfig) {
	const attributes = { httpOnly: true, secure: config.secure, sameSite: 'lax', path: '/' } as const;
	return betterAuth({
		appName: 'Retail Tycoon',
		baseURL: config.origin,
		basePath: NATIVE_PATH,
		secret: config.secret,
		database: { db, type: 'postgres', schemaName: 'auth', transaction: !db.isTransaction },
		trustedOrigins: [config.origin],
		emailAndPassword: {
			enabled: true,
			autoSignIn: true,
			requireEmailVerification: false,
			minPasswordLength: 15,
			maxPasswordLength: 128,
			password: {
				hash: (password) =>
					hash(password, {
						algorithm: Algorithm.Argon2id,
						memoryCost: 65536,
						timeCost: 3,
						parallelism: 1,
					}),
				verify: ({ hash: encoded, password }) => verify(encoded, password),
			},
		},
		session: { expiresIn: 7 * 86400, disableSessionRefresh: true, cookieCache: { enabled: false } },
		advanced: {
			useSecureCookies: false,
			defaultCookieAttributes: attributes,
			cookies: { session_token: { name: sessionCookieName(config.secure), attributes } },
			database: { generateId: 'uuid', validateSchema: !db.isTransaction },
		},
		rateLimit: { enabled: false },
		telemetry: { enabled: false },
		logger: { disabled: true },
	});
}
