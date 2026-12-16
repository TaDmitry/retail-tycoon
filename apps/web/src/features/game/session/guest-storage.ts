const envelope = 'retail.guest:';
const prefix = envelope + 'gzip1:';
const compressionThreshold = 2_500_000;
const maxDecodedBytes = 24 * 1024 * 1024;
const maxBase64Chars = 8 * 1024 * 1024;
const chunkSize = 0x8000;

export class UnsupportedGuestEncoding extends Error {}

export function isPackedGuestStorage(raw: string) {
	return raw.startsWith(prefix);
}

export function guestStorageNearLimit(raw: string | null) {
	return raw !== null && raw.length >= 3_750_000;
}

function source(bytes: Uint8Array<ArrayBuffer>) {
	let offset = 0;
	return new ReadableStream<Uint8Array<ArrayBuffer>>({
		pull(controller) {
			if (offset >= bytes.length) {
				controller.close();
				return;
			}
			const end = Math.min(offset + chunkSize, bytes.length);
			controller.enqueue(bytes.subarray(offset, end));
			offset = end;
		},
	});
}

function asBase64(bytes: Uint8Array<ArrayBuffer>) {
	const parts: string[] = [];
	for (let offset = 0; offset < bytes.length; offset += chunkSize) {
		parts.push(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)));
	}
	return btoa(parts.join(''));
}

function fromBase64(payload: string) {
	if (!payload.length || payload.length > maxBase64Chars || payload.length % 4 !== 0)
		throw new SyntaxError('Invalid guest save payload size');
	const binary = atob(payload);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

export async function encodeGuestStorage(json: string, keepPacked = false): Promise<string> {
	if (
		(!keepPacked && json.length < compressionThreshold) ||
		json.length > maxDecodedBytes ||
		typeof CompressionStream !== 'function' ||
		typeof DecompressionStream !== 'function'
	)
		return json;

	const bytes = new TextEncoder().encode(json);
	if (bytes.length > maxDecodedBytes) return json;
	try {
		const gzip = source(bytes).pipeThrough(new CompressionStream('gzip'));
		const packed = new Uint8Array(await new Response(gzip).arrayBuffer());
		const base64 = asBase64(packed);
		if (base64.length > maxBase64Chars) return json;
		const stored = prefix + String(bytes.length) + ':' + base64;
		return stored.length < json.length ? stored : json;
	} catch {
		// Compression is optional. The caller still atomically commits only if setItem succeeds.
		return json;
	}
}

export async function decodeGuestStorage(raw: string): Promise<unknown> {
	if (!raw.startsWith(envelope)) return JSON.parse(raw) as unknown;
	if (!raw.startsWith(prefix) || typeof DecompressionStream !== 'function')
		throw new UnsupportedGuestEncoding('Guest storage encoding unavailable');

	try {
		const separator = raw.indexOf(':', prefix.length);
		if (separator < 0) throw new SyntaxError('Missing guest save size');
		const length = raw.slice(prefix.length, separator);
		if (!/^[1-9]\d{0,7}$/u.test(length)) throw new SyntaxError('Invalid guest save size');
		const expected = Number(length);
		if (expected > maxDecodedBytes) throw new SyntaxError('Guest save exceeds decoded size limit');

		const compressed = fromBase64(raw.slice(separator + 1));
		const bytes = new Uint8Array(expected);
		const reader = source(compressed).pipeThrough(new DecompressionStream('gzip')).getReader();
		let offset = 0;
		try {
			for (;;) {
				const chunk = await reader.read();
				if (chunk.done) break;
				if (chunk.value.length > expected - offset) {
					await reader.cancel().catch(() => undefined);
					throw new SyntaxError('Guest save exceeds declared size');
				}
				bytes.set(chunk.value, offset);
				offset += chunk.value.length;
			}
		} finally {
			reader.releaseLock();
		}
		if (offset !== expected) throw new SyntaxError('Unexpected guest save size');
		return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
	} catch {
		throw new SyntaxError('Invalid compressed guest save');
	}
}
