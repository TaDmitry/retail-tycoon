import assert from 'node:assert/strict';
import { once } from 'node:events';
import { IncomingMessage } from 'node:http';
import { createServer, Socket } from 'node:net';
import { test } from 'node:test';

import { BadRequestException } from '@nestjs/common';
import { currentEconomyVersion, snapshot, version } from '@retail-tycoon/game-core';
import type { Request } from 'express';
import {
	DummyDriver,
	Kysely,
	PostgresAdapter,
	PostgresIntrospector,
	PostgresQueryCompiler,
} from 'kysely';

import { createApplication } from '../src/bootstrap.js';
import { AuthService } from '../src/modules/auth/auth.service.js';
import { GameController } from '../src/modules/game/game.controller.js';
import { loadConfig, loadDatabaseConfig } from '../src/platform/config/config.js';
import { createDatabase, type Database } from '../src/platform/database/database.js';
import { PlatformLogger } from '../src/platform/observability/platform-logger.js';
import { testAuth } from './auth-config.js';

const localUrl = 'postgresql://retail_runtime:local-fixture@127.0.0.1:55432/retail_tycoon';

await test('starts and replaces an account save on the current economy without accepting a client override', async (context) => {
	const db: Database = new Kysely({
		dialect: {
			createAdapter: () => new PostgresAdapter(),
			createDriver: () => new DummyDriver(),
			createIntrospector: (database) => new PostgresIntrospector(database),
			createQueryCompiler: () => new PostgresQueryCompiler(),
		},
	});
	context.after(() => db.destroy());
	const id = '00000000-0000-4000-8000-000000000003';
	const auth = new AuthService(db, testAuth);
	context.mock.method(auth, 'requireOwner', () =>
		Promise.resolve({ id, email: 'fixture@example.test', emailVerified: false })
	);
	const writes = context.mock.method(db.getExecutor(), 'executeQuery', () =>
		Promise.resolve({ rows: [{ owner_id: id }] })
	);
	const headers = new Headers({
		'X-Auth-Bridge': testAuth.bffSecret,
		'Origin': testAuth.origin,
		'Content-Type': 'application/json',
	});
	const socket = new Socket();
	context.after(() => {
		socket.destroy();
	});
	const request = Object.assign(new IncomingMessage(socket), {
		method: 'POST',
		get: (key: string) => headers.get(key) ?? undefined,
	}) as Request;
	const controller = new GameController(auth, db);
	await assert.rejects(
		controller.save(request, { kind: 'start', economyVersion: 1 }),
		BadRequestException
	);
	const { game: created } = await controller.save(request, { kind: 'start' });
	const { game: replaced } = await controller.save(request, {
		kind: 'replace',
		saveVersion: version(created),
	});
	assert.equal(created.economyVersion, currentEconomyVersion);
	assert.equal(replaced.economyVersion, currentEconomyVersion);
	assert.notEqual(replaced.id, created.id);
	assert.deepEqual(
		writes.mock.calls.map(({ arguments: [query] }) => query?.parameters),
		[
			[id, JSON.stringify(snapshot(created))],
			[JSON.stringify(snapshot(replaced)), id, version(created)],
		]
	);
});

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
