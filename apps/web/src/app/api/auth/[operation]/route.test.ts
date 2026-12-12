import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET, POST } from './route';

const origin = 'http://127.0.0.1:33100';
const cookie = 'retail-local.session_token=signed.test.value';
const context = (operation: string) => ({ params: Promise.resolve({ operation }) });
const request = (operation: string, init?: RequestInit) =>
	new Request(origin + '/api/auth/' + operation, init);
const upstream = vi.fn<typeof fetch>();

beforeEach(() => {
	upstream.mockReset();
	vi.stubGlobal('fetch', upstream);
	vi.stubEnv('WEB_ORIGIN', origin);
	vi.stubEnv('API_PORT', '34100');
	vi.stubEnv('AUTH_BFF_SECRET', 'f'.repeat(64));
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

describe('auth BFF', () => {
	it('fails closed on missing Origin, foreign Origin, non-JSON or unknown operations', async () => {
		const origins = [null, 'https://other.example.test'];
		for (const value of origins) {
			const headers = new Headers({ 'Content-Type': 'application/json' });
			if (value) headers.set('Origin', value);
			const response = await POST(
				request('logout', { method: 'POST', headers, body: '{}' }),
				context('logout')
			);
			expect(response.status).toBe(403);
		}
		const wrongType = await POST(
			request('logout', {
				method: 'POST',
				headers: { 'Origin': origin, 'Content-Type': 'text/plain' },
				body: '{}',
			}),
			context('logout')
		);
		expect(wrongType.status).toBe(415);
		const oversized = await POST(
			request('login', {
				method: 'POST',
				headers: { 'Origin': origin, 'Content-Type': 'application/json' },
				body: 'a'.repeat(4097),
			}),
			context('login')
		);
		expect(oversized.status).toBe(413);
		expect((await GET(request('native'), context('native'))).status).toBe(404);
		expect(upstream).not.toHaveBeenCalled();
	});

	it('forwards the allowed cookie and selected response cookies and drops client identity headers', async () => {
		const headers = new Headers();
		headers.append('Set-Cookie', 'other=ignored');
		headers.append('Set-Cookie', cookie + '; Path=/; HttpOnly; SameSite=Lax');
		upstream.mockResolvedValue(Response.json({ user: null }, { headers }));
		const response = await GET(
			request('session', {
				headers: {
					'Cookie': 'other=ignored; ' + cookie,
					'X-User-Id': 'fake',
					'X-Auth-Bridge': 'fake',
				},
			}),
			context('session')
		);
		const [url, init] = upstream.mock.calls[0] ?? [];
		expect(url).toBe('http://127.0.0.1:34100/internal/auth/session');
		expect(new Headers(init?.headers).get('cookie')).toBe(cookie);
		expect(new Headers(init?.headers).has('x-user-id')).toBe(false);
		expect(new Headers(init?.headers).get('x-auth-bridge')).toBe('f'.repeat(64));
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(response.headers.getSetCookie()).toEqual([cookie + '; Path=/; HttpOnly; SameSite=Lax']);
	});

	it.each(['session', 'account'])('forwards infrastructure errors from %s', async (operation) => {
		const error = { code: 'INFRASTRUCTURE_UNAVAILABLE' };
		upstream.mockResolvedValue(Response.json(error, { status: 503 }));
		const response = await GET(
			request(operation, { headers: { Cookie: cookie } }),
			context(operation)
		);
		expect(response.status).toBe(503);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(response.headers.getSetCookie()).toEqual([]);
		expect(await response.json()).toEqual(error);
	});

	it('distinguishes an unavailable Nest transport from a guest response', async () => {
		upstream.mockRejectedValue(new TypeError('connection refused'));
		const response = await GET(request('session'), context('session'));
		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ code: 'INFRASTRUCTURE_UNAVAILABLE' });
		expect(response.headers.getSetCookie()).toEqual([]);
	});
});
