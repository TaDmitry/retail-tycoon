const GET_OPERATIONS = new Set(['session', 'account']);
const POST_OPERATIONS = new Set(['register', 'login', 'logout']);
const MAX_BODY_BYTES = 4096;

function failure(status: number, code: string) {
	return Response.json({ code }, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function readBody(request: Request) {
	const reader = request.body?.getReader();
	if (!reader) return '';
	const decoder = new TextDecoder('utf-8', { fatal: true });
	let length = 0;
	let text = '';
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) return text + decoder.decode();
			length += value.byteLength;
			if (length > MAX_BODY_BYTES) {
				await reader.cancel();
				return null;
			}
			text += decoder.decode(value, { stream: true });
		}
	} finally {
		reader.releaseLock();
	}
}

async function forward(request: Request, operation: string, mutation: boolean) {
	const origin = URL.parse(process.env.WEB_ORIGIN ?? '');
	const secret = process.env.AUTH_BFF_SECRET ?? '';
	const port = process.env.API_PORT ?? '4100';
	if (
		!origin ||
		origin.origin !== process.env.WEB_ORIGIN ||
		(origin.protocol !== 'https:' &&
			!(origin.protocol === 'http:' && origin.hostname === '127.0.0.1')) ||
		!/^[a-f0-9]{64}$/u.test(secret) ||
		!/^[0-9]{1,5}$/u.test(port) ||
		Number(port) < 1 ||
		Number(port) > 65535
	)
		return failure(503, 'INFRASTRUCTURE_UNAVAILABLE');

	const headers = new Headers({ 'X-Auth-Bridge': secret });
	const cookieName =
		origin.protocol === 'https:' ? '__Host-retail.session_token' : 'retail-local.session_token';
	const cookie = request.headers
		.get('cookie')
		?.split(';')
		.map((entry) => entry.trim())
		.filter((entry) => entry.startsWith(cookieName + '='))
		.join('; ');
	if (cookie && cookie.length <= 4096) headers.set('Cookie', cookie);

	let body: string | undefined;
	if (mutation) {
		if (request.headers.get('origin') !== origin.origin) return failure(403, 'ORIGIN_REJECTED');
		if (
			request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !==
			'application/json'
		) {
			return failure(415, 'UNSUPPORTED_MEDIA_TYPE');
		}
		try {
			const read = await readBody(request);
			if (read === null) return failure(413, 'PAYLOAD_TOO_LARGE');
			body = read;
		} catch {
			return failure(400, 'INVALID_REQUEST');
		}
		headers.set('Origin', origin.origin);
		headers.set('Content-Type', 'application/json');
	}

	try {
		const upstream = await fetch('http://127.0.0.1:' + port + '/internal/auth/' + operation, {
			method: request.method,
			headers,
			body,
			redirect: 'error',
			cache: 'no-store',
			signal: AbortSignal.timeout(10_000),
		});
		const responseHeaders = new Headers({
			'Cache-Control': 'no-store',
			'Content-Type': 'application/json',
		});
		for (const value of upstream.headers.getSetCookie()) {
			if (value.startsWith(cookieName + '=')) responseHeaders.append('Set-Cookie', value);
		}
		return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
	} catch {
		return failure(503, 'INFRASTRUCTURE_UNAVAILABLE');
	}
}

export async function GET(request: Request, context: RouteContext<'/api/auth/[operation]'>) {
	const { operation } = await context.params;
	return GET_OPERATIONS.has(operation)
		? forward(request, operation, false)
		: failure(404, 'NOT_FOUND');
}

export async function POST(request: Request, context: RouteContext<'/api/auth/[operation]'>) {
	const { operation } = await context.params;
	return POST_OPERATIONS.has(operation)
		? forward(request, operation, true)
		: failure(404, 'NOT_FOUND');
}
