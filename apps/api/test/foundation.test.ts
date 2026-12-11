import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { test } from 'node:test';

import { createApplication } from '../src/bootstrap.js';
import { loadConfig, loadDatabaseConfig } from '../src/platform/config/config.js';
import { createDatabase } from '../src/platform/database/database.js';
import { PlatformLogger } from '../src/platform/observability/platform-logger.js';
import { testAuth } from './auth-config.js';

const localUrl = 'postgresql://retail_runtime:local-fixture@127.0.0.1:55432/retail_tycoon';

await test('accepts the dedicated local URL and rejects malformed ports and unsafe migration targets', () => {
	assert.equal(loadConfig({ DATABASE_URL: localUrl }).port, 4100);
	assert.throws(() => loadConfig({ DATABASE_URL: localUrl, API_PORT: '1e3' }), /API_PORT/u);
	assert.throws(() => loadConfig({ DATABASE_URL: localUrl + '?sslmode=disable' }), /DATABASE_URL/u);
	assert.throws(
		() => loadDatabaseConfig({ MIGRATION_DATABASE_URL: localUrl }, 'retail_migrator'),
		/MIGRATION_DATABASE_URL/u
	);
	assert.throws(
		() =>
			loadDatabaseConfig(
				{ MIGRATION_DATABASE_URL: localUrl.replace('127.0.0.1', 'example.test') },
				'retail_migrator'
			),
		/MIGRATION_DATABASE_URL/u
	);
});

await test('reports liveness independently and returns a sanitized readiness failure', async (context) => {
	const unavailable = createServer((socket) => {
		socket.destroy();
	});
	unavailable.listen(0, '127.0.0.1');
	await once(unavailable, 'listening');
	context.after(() => {
		unavailable.close();
	});
	const address = unavailable.address();
	assert(address && typeof address !== 'string');
	const logger = new PlatformLogger();
	const db = createDatabase(
		{ url: localUrl.replace('55432', String(address.port)), timeoutMs: 300 },
		logger
	);
	const app = await createApplication(db, testAuth, logger);
	context.after(() => app.close());
	await app.listen(0, '127.0.0.1');
	const origin = await app.getUrl();

	const live = await fetch(origin + '/health/live', {
		headers: { Origin: 'https://example.test' },
	});
	assert.equal(live.status, 200);
	assert.deepEqual(await live.json(), { status: 'ok' });
	assert.equal(live.headers.get('cache-control'), 'no-store');
	assert.equal(live.headers.get('x-content-type-options'), 'nosniff');
	assert.equal(live.headers.get('x-powered-by'), null);
	assert.equal(live.headers.get('access-control-allow-origin'), null);

	const ready = await fetch(origin + '/health/ready', {
		headers: { 'X-Request-ID': 'not-a-uuid' },
	});
	assert.equal(ready.status, 503);
	const requestId = ready.headers.get('x-request-id');
	assert.match(requestId ?? '', /^[a-f\d-]{36}$/u);
	assert.deepEqual(await ready.json(), {
		code: 'INFRASTRUCTURE_UNAVAILABLE',
		message: 'Infrastructure unavailable',
		requestId,
	});

	const missing = await fetch(origin + '/missing', {
		headers: { 'X-Request-ID': requestId ?? '' },
	});
	assert.equal(missing.status, 404);
	assert.deepEqual(await missing.json(), {
		code: 'NOT_FOUND',
		message: 'Resource not found',
		requestId,
	});

	const malformed = await fetch(origin + '/health/live', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: '{',
	});
	assert.equal(malformed.status, 400);
	assert.deepEqual(await malformed.json(), {
		code: 'INVALID_REQUEST',
		message: 'Invalid request',
		requestId: malformed.headers.get('x-request-id'),
	});
});
