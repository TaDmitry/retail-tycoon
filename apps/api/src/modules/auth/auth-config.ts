export interface AuthConfig {
	origin: string;
	secret: string;
	bffSecret: string;
	secure: boolean;
}

export function loadAuthConfig(env: NodeJS.ProcessEnv): AuthConfig {
	const origin = URL.parse(env.WEB_ORIGIN ?? '');
	const secret = env.AUTH_SECRET ?? '';
	const bffSecret = env.AUTH_BFF_SECRET ?? '';
	if (
		!origin ||
		origin.origin !== env.WEB_ORIGIN ||
		(origin.protocol !== 'https:' &&
			!(origin.protocol === 'http:' && origin.hostname === '127.0.0.1')) ||
		!/^[a-f0-9]{64}$/u.test(secret) ||
		!/^[a-f0-9]{64}$/u.test(bffSecret) ||
		secret === bffSecret
	) {
		throw new Error('Configure WEB_ORIGIN and two independent 32-byte auth secrets');
	}
	return { origin: origin.origin, secure: origin.protocol === 'https:', secret, bffSecret };
}

export const AUTH_CONFIG = Symbol('AUTH_CONFIG');

export function sessionCookieName(secure: boolean) {
	return secure ? '__Host-retail.session_token' : 'retail-local.session_token';
}
