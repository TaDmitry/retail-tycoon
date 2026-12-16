// In isolated test infrastructure only, see docs for reproduction.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';

import {
	availableBusiness,
	type Command,
	contributionFields,
	createGame,
	decodeGuest,
	defaultFilter,
	developmentQuote,
	encodeGuest,
	type Entry,
	execute,
	type FinanceView,
	type Game,
	type Intent,
	type JournalCommand,
	localFinance,
	operationRows,
	outletRules,
	pack,
	reconcile,
	snapshot,
	version,
} from '@retail-tycoon/game-core';
import { CompiledQuery, Kysely, PostgresDialect, sql } from 'kysely';
import { Pool } from 'pg';

import { createApplication } from '../src/bootstrap.js';
import { AuthService } from '../src/modules/auth/auth.service.js';
import { loadAuthConfig } from '../src/modules/auth/auth-config.js';
import { readJournal, readSaved } from '../src/modules/game/ledger.js';
import { loadDatabaseConfig } from '../src/platform/config/config.js';
import { createDatabase, type Database } from '../src/platform/database/database.js';
import { PlatformLogger } from '../src/platform/observability/platform-logger.js';

const seed = '00000000-0000-4000-8000-000000000001';
const finalFixtureDay = 310;
const sampleSize = 11;
type Mode = 'fixed' | 'adaptive';

function summary(samples: readonly number[]) {
	const ordered = samples.toSorted((a, b) => a - b);
	const pick = (p: number) =>
		Math.round((ordered[Math.ceil(ordered.length * p) - 1] ?? 0) * 100) / 100;
	return { n: samples.length, medianMs: pick(0.5), p95Ms: pick(0.95) };
}

async function timed<T>(f: () => T | Promise<T>) {
	const start = performance.now();
	const value = await f();
	return { value, ms: performance.now() - start };
}

async function measure(f: () => unknown) {
	await f();
	await f();
	const values: number[] = [];
	for (let i = 0; i < sampleSize; i++) values.push((await timed(f)).ms);
	return summary(values);
}

function fixture(id: string, outlets: 1 | 2, mode: Mode, throughEnd = false) {
	let game = createGame(id, seed);
	const entries: Entry[] = [];
	const records: JournalCommand[] = [];
	const command = (intent: Intent, outletId: number | null): Command => ({
		...intent,
		outletId,
		gameId: game.id,
		revision: game.revision,
		commandId: '10000000-0000-4000-8000-' + String(game.revision).padStart(12, '0'),
	});
	function send(intent: Intent, outletId: number | null) {
		const cmd = command(intent, outletId);
		const result = execute(game, cmd);
		if ('error' in result)
			throw Error(JSON.stringify({ day: game.day, intent, error: result.error }));
		records.push({
			commandId: cmd.commandId,
			revision: result.game.revision,
			outletId,
			day: game.day,
			kind: cmd.kind,
			intent: cmd,
			result: result.effect,
		});
		entries.push(pack(cmd, result.effect));
		game = result.game;
	}
	while (game.status === 'active' && (throughEnd || game.day < finalFixtureDay)) {
		if (!developmentQuote(game, 'upgrade', 1).error) send({ kind: 'upgrade' }, 1);
		else if (outlets === 2 && !developmentQuote(game, 'open', 2).error) send({ kind: 'open' }, 2);
		const automated = game.outlets.length === outlets && game.stage !== 'kiosk';
		for (const outlet of game.outlets) {
			let budget = availableBusiness(game);
			const lines = [];
			for (const p of outletRules[outlet.type].products) {
				const row = outlet.stock.find(({ productId }) => productId === p.id);
				assert(row);
				const retailCents = Math.round(p.marketCents + p.costCents / 2);
				if (row.retailCents !== retailCents)
					send({ kind: 'price', productId: p.id, retailCents }, outlet.id);
				const limit = (outlet.type === 'kiosk' ? 2 : 3) * p.baseDemand;
				if (automated) {
					if (!game.rules.some((rule) => rule.outletId === outlet.id && rule.productId === p.id))
						send(
							{
								kind: 'rule',
								productId: p.id,
								threshold: limit,
								quantity: limit,
								enabled: true,
								maxUnitCents: p.costCents,
								maxBudgetCents: null,
								mode,
								coverageDays: 3,
							},
							outlet.id
						);
				} else {
					const quantity = Math.min(limit - row.quantity, Math.floor(budget / p.costCents));
					if (quantity > 0) {
						lines.push({ productId: p.id, quantity, unitCents: p.costCents });
						budget -= quantity * p.costCents;
					}
				}
			}
			if (lines.length) send({ kind: 'buy', lines }, outlet.id);
		}
		send({ kind: 'advance', day: game.day }, null);
	}
	assert.equal(game.day, throughEnd ? game.start.campaignDays : finalFixtureDay);
	if (throughEnd) assert.equal(game.status, 'complete');
	assert.equal(game.outlets.length, outlets);
	assert.equal(reconcile(game, records).audit.status, 'balanced');
	return { game, entries, records };
}

interface QuerySample {
	sql: string;
	endedAt: number;
	ms: number;
	compiled?: CompiledQuery;
}

async function explain(db: Database, query: CompiledQuery) {
	const result = await db.executeQuery<{
		'QUERY PLAN': [
			{
				'Execution Time': number;
				'JIT'?: { Functions: number; Timing?: Record<string, number> };
				'Plan': {
					'Node Type': string;
					'Actual Rows': number;
					'Actual Loops': number;
					'Plan Rows': number;
					'Total Cost': number;
					'Shared Hit Blocks'?: number;
					'Shared Read Blocks'?: number;
				};
			},
		];
	}>(
		CompiledQuery.raw('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + query.sql, [...query.parameters])
	);
	const plan = result.rows[0]?.['QUERY PLAN'][0];
	assert(plan);
	return {
		ms: plan['Execution Time'],
		rows: plan.Plan['Actual Rows'],
		node: plan.Plan['Node Type'],
		loops: plan.Plan['Actual Loops'],
		estimatedRows: plan.Plan['Plan Rows'],
		estimatedCost: plan.Plan['Total Cost'],
		jit: plan.JIT,
		hit: plan.Plan['Shared Hit Blocks'],
		read: plan.Plan['Shared Read Blocks'],
	};
}

async function explainSeries(db: Database, query: CompiledQuery) {
	await explain(db, query);
	await explain(db, query);
	const pg: number[] = [],
		wall: number[] = [];
	let plan: Awaited<ReturnType<typeof explain>> | undefined;
	for (let i = 0; i < sampleSize; i++) {
		const sample = await timed(() => explain(db, query));
		plan = sample.value;
		pg.push(plan.ms);
		wall.push(sample.ms);
	}
	return { execution: summary(pg), roundTrip: summary(wall), plan };
}

class RollbackScratch extends Error {
	constructor(readonly value: Awaited<ReturnType<typeof explainSeries>>) {
		super('Rollback isolated aggregation fixture');
	}
}
async function splitFinance(db: Database, scratch: Database, finance: CompiledQuery) {
	const boundary = finance.sql.indexOf('), period as (');
	assert(boundary >= 0, 'Finance projection boundary changed. Update benchmark for actual query.');
	const prefix = finance.sql.slice(0, boundary + 1);
	const count = Math.max(0, ...[...prefix.matchAll(/\$(\d+)/gu)].map((match) => Number(match[1])));
	const params = finance.parameters.slice(0, count);
	const projection = CompiledQuery.raw(prefix + ' select * from journal', params);
	const projected = await explainSeries(db, projection);
	// Runtime has no TEMP/DDL rights. Materialize once under the migration role in the
	// isolated database and roll back unconditionally. This excludes projection from sums.
	const aggregate = await scratch
		.transaction()
		.execute(async (trx) => {
			await trx.executeQuery(
				CompiledQuery.raw(
					'create table retail_tycoon.qa_load_projection as ' + projection.sql,
					params
				)
			);
			const sum =
				sql`select count(*),${sql.join(contributionFields.map((field) => sql`sum(${sql.ref(field)})`))}
			from retail_tycoon.qa_load_projection`.compile(trx);
			throw new RollbackScratch(await explainSeries(trx, sum));
		})
		.catch((cause: unknown) => {
			if (!(cause instanceof RollbackScratch)) throw cause;
			return cause.value;
		});
	return { projected, aggregate };
}

if (process.env.RETAIL_ISOLATED_BENCHMARK !== '1')
	throw Error('Requires dedicated benchmark database, not a developer database.');
const logger = new PlatformLogger();
logger.setLogLevels(['error']);
const config = loadDatabaseConfig(process.env, 'retail_runtime');
const migration = createDatabase(loadDatabaseConfig(process.env, 'retail_migrator'), logger);
const trace: QuerySample[] = [];
const runtime: Database = new Kysely({
	dialect: new PostgresDialect({
		pool: new Pool({
			connectionString: config.url,
			max: 4,
			connectionTimeoutMillis: config.timeoutMs,
			query_timeout: config.timeoutMs,
			statement_timeout: config.timeoutMs,
			idleTimeoutMillis: 10000,
		}),
	}),
	log(event) {
		if (event.level !== 'query') return;
		const sqlText = event.query.sql.trim();
		trace.push({
			sql: sqlText,
			endedAt: performance.now(),
			ms: event.queryDurationMillis,
			...(sqlText.startsWith('with ledger as materialized') ? { compiled: event.query } : {}),
		});
	},
});
const origin = 'http://127.0.0.1:3100';
const auth = loadAuthConfig({
	WEB_ORIGIN: origin,
	AUTH_SECRET: randomBytes(32).toString('hex'),
	AUTH_BFF_SECRET: randomBytes(32).toString('hex'),
});
const app = await createApplication(runtime, auth, logger);
const emails: string[] = [];
await mkdir('.cache/load', { recursive: true });
try {
	await app.listen(0, '127.0.0.1');
	const url = await app.getUrl();
	const target = '/api/v1/game';
	const request = async (path: string, init?: RequestInit) => {
		try {
			return await fetch(url + path, init);
		} catch (cause) {
			throw Error('Loopback ' + (init?.method ?? 'GET') + ' ' + (path.split('?')[0] ?? path), {
				cause,
			});
		}
	};
	const compactSteps = process.env.RETAIL_BENCH_COMPACT === '1';
	const operatingSystem = process.platform + ' ' + process.arch;
	const { rows } = await sql<{ version: string }>`select version()`.execute(runtime);
	console.log(
		JSON.stringify({
			node: process.version,
			operatingSystem,
			postgres: rows[0]?.version,
			seed,
			sampleSize,
			fixtureDay: finalFixtureDay,
			transport: compactSteps ? 'receipt' : 'snapshot',
		})
	);
	for (const [outlets, mode] of [
		[1, 'fixed'],
		[1, 'adaptive'],
		[2, 'fixed'],
		[2, 'adaptive'],
	] as const) {
		const key = String(outlets) + '-' + mode;
		if (process.env.RETAIL_BENCH_CASE && process.env.RETAIL_BENCH_CASE !== key) continue;
		const email = randomUUID() + '@example.test';
		emails.push(email);
		const password = randomBytes(18).toString('hex');
		const baseHeaders = {
			origin,
			'content-type': 'application/json',
			'x-auth-bridge': auth.bffSecret,
			'connection': 'close',
		};
		const register = await request('/internal/auth/register', {
			method: 'POST',
			headers: baseHeaders,
			body: JSON.stringify({ email, password }),
		});
		assert.equal(register.status, 201);
		const cookie = register.headers.getSetCookie()[0]?.split(';')[0];
		assert(cookie);
		const { id: owner } = await app.get(AuthService).requireOwner(cookie);
		const headers = { ...baseHeaders, cookie };
		const post = (body: object, path = target) =>
			request(path, { method: 'POST', headers, body: JSON.stringify(body) });
		const started = await post({ kind: 'start' });
		assert.equal(started.status, 201);
		const first = ((await started.json()) as { game: Game }).game;
		const { game, entries, records } = fixture(first.id, outlets, mode);
		const rowValues = records.map((row) => ({
			revision: row.revision,
			command_id: row.commandId,
			day: row.day,
			outlet_id: row.outletId,
			kind: row.kind,
			intent: row.intent,
			result: row.result,
		}));
		await migration.transaction().execute(async (trx) => {
			await sql`update retail_tycoon.game set state=${JSON.stringify(snapshot(game))}::jsonb where owner_id=${owner}`.execute(
				trx
			);
			await sql`insert into retail_tycoon.ledger(owner_id,game_id,revision,command_id,day,outlet_id,kind,intent,result)
				select ${owner},${game.id},revision,command_id,day,outlet_id,kind,intent,result
				from jsonb_to_recordset(${JSON.stringify(rowValues)}::jsonb)
				as items(revision bigint,command_id uuid,day integer,outlet_id integer,kind text,intent jsonb,result jsonb)`.execute(
				trx
			);
		});

		const raw = encodeGuest(game, entries);
		await writeFile('.cache/load/' + key + '.json', raw);
		if (key === '2-adaptive' && process.env.RETAIL_BENCH_FULL === '1') {
			const full = fixture(first.id, 2, 'adaptive', true);
			const saved = encodeGuest(full.game, full.entries);
			assert.equal(decodeGuest(JSON.parse(saved))?.audit.status, 'balanced');
			await writeFile('.cache/load/2-adaptive-full.json', saved);
			console.log(
				JSON.stringify({
					fixture: '2-adaptive-full',
					day: full.game.day,
					commands: full.entries.length,
					effects: reconcile(full.game, full.records).commands.flatMap(operationRows).length,
					bytes: Buffer.byteLength(saved),
				})
			);
		}
		const local = reconcile(game, records);
		const effects = local.commands.flatMap(operationRows).length;
		assert(effects >= 5000);
		const readGame = await measure(async () => await readSaved(runtime, owner));
		const readEntries = await measure(async () => await readJournal(runtime, owner, game.id));
		const dbHistory = await readJournal(runtime, owner, game.id);
		const dbGame = await readSaved(runtime, owner);
		assert.deepEqual(dbGame, game);
		const audit = await measure(() => {
			assert.equal(reconcile(game, dbHistory).audit.status, 'balanced');
		});
		const damaged = { ...game, businessCents: game.businessCents + 1 };
		const diagnose = await measure(() => {
			assert.equal(reconcile(damaged, dbHistory).audit.status, 'mismatch');
		});
		const encode = await measure(() => encodeGuest(game, entries));
		const restore = await measure(() => {
			assert.equal(decodeGuest(JSON.parse(raw))?.audit.status, 'balanced');
		});

		const filter = { ...defaultFilter, scope: outlets, query: 'bread', page: 2 } as const;
		const params = new URLSearchParams({ version: version(game) });
		for (const [key, value] of Object.entries(filter)) params.set(key, String(value));
		const selectFinance = async () => {
			const response = await request(target + '/finance?' + params.toString(), { headers });
			assert.equal(response.status, 200);
			return (await response.json()) as FinanceView;
		};
		trace.length = 0;
		const httpFinance = await measure(selectFinance);
		const actual = await selectFinance();
		assert.deepEqual(actual, localFinance(game, local.commands, local.audit, filter));
		const financeSamples = trace.flatMap((q) => (q.compiled ? [q] : []));
		const query = financeSamples.at(-1)?.compiled;
		assert(query, 'No SQL finance projection observed');
		const sqlCombined = summary(financeSamples.slice(-sampleSize).map((q) => q.ms));
		if (process.env.RETAIL_BENCH_EXPLAIN === '1') {
			const stats =
				await sql`select reltuples, relpages, s.n_live_tup, s.n_dead_tup, s.analyze_count,s.autoanalyze_count
				from pg_class c join pg_namespace n on n.oid=c.relnamespace
				join pg_stat_all_tables s on s.relid=c.oid
				where n.nspname='retail_tycoon' and c.relname='ledger'`.execute(runtime);
			const current = await sql`show jit`.execute(runtime);
			const above = await sql`show jit_above_cost`.execute(runtime);
			const configured = await explainSeries(runtime, query).catch((error: unknown) => ({
				error: error instanceof Error ? error.message : 'Unknown EXPLAIN failure',
			}));
			const jitOff = await runtime.transaction().execute(async (trx) => {
				await sql`set local jit=off`.execute(trx);
				assert.deepEqual(
					(await trx.executeQuery(query)).rows,
					(await runtime.executeQuery(query)).rows
				);
				return explainSeries(trx, query);
			});
			console.log(
				JSON.stringify({
					outlets,
					mode,
					sqlCombined,
					stats: stats.rows,
					jit: current.rows,
					above: above.rows,
					configured,
					jitOff,
				})
			);
			continue;
		}
		const sqlSplit = await splitFinance(runtime, migration, query);
		const counts = await sql<{ rows: number; bytes: string }>`select count(*)::integer as rows,
			sum(pg_column_size(intent)+pg_column_size(result))::text as bytes from retail_tycoon.ledger
			where owner_id=${owner} and game_id=${game.id}`.execute(runtime);
		const serverVersion = version(game);
		const steps: Extract<Command, { kind: 'advance' }>[] = [];
		let expected = game;
		for (let i = 0; i < 30; i++) {
			const command: Command = {
				kind: 'advance',
				day: expected.day,
				outletId: null,
				gameId: expected.id,
				commandId: '20000000-0000-4000-8000-' + String(expected.revision).padStart(12, '0'),
				revision: expected.revision,
			};
			const result = execute(expected, command);
			assert('game' in result);
			expected = result.game;
			steps.push(command);
		}
		const locks: number[] = [];
		const latency: number[] = [];
		let wireBytes = 0;
		let applied = game;
		const timing = await timed(async () => {
			for (const command of steps) {
				trace.length = 0;
				const call = await timed(async () => {
					const response = await post(command, compactSteps ? target + '/advance-step' : target);
					assert.equal(response.status, 201);
					const body = await response.text();
					wireBytes += Buffer.byteLength(body);
					if (compactSteps) {
						const { receipt } = JSON.parse(body) as {
							receipt: {
								day: number;
								commandId: string;
								committedRevision: number;
								currentRevision: number;
							};
						};
						assert.equal(receipt.day, command.day);
						assert.equal(receipt.commandId, command.commandId);
						assert.equal(receipt.committedRevision, command.revision + 1);
						assert.equal(receipt.currentRevision, command.revision + 1);
						return null;
					}
					return (JSON.parse(body) as { game: Game }).game;
				});
				if (call.value) applied = call.value;
				latency.push(call.ms);
				const lock = trace.find((q) => /from retail_tycoon\.game where .*for update/iu.test(q.sql));
				const commit = trace.find((q) => q.sql.toLowerCase() === 'commit');
				assert(lock && commit, 'Missing monitored command lock/commit');
				locks.push(commit.endedAt - lock.endedAt);
			}
		});
		assert.equal(version(game), serverVersion);
		if (!compactSteps) assert.deepEqual(applied, expected);
		assert.deepEqual(await readSaved(runtime, owner), expected);
		const refresh = await timed(async () => {
			const response = await request(target, { headers });
			assert.equal(response.status, 200);
			const body = await response.text();
			assert.deepEqual((JSON.parse(body) as { game: Game }).game, expected);
			return Buffer.byteLength(body);
		});
		console.log(
			JSON.stringify({
				outlets,
				mode,
				commands: entries.length,
				effects,
				fixtureBytes: Buffer.byteLength(raw),
				reportBytes: Buffer.byteLength(JSON.stringify(game.reports)),
				ledgerBytes: Buffer.byteLength(JSON.stringify(dbHistory)),
				pgColumnBytes: counts.rows[0]?.bytes,
				pgRows: counts.rows[0]?.rows,
				readGame,
				readEntries,
				audit,
				diagnose,
				sqlCombined,
				sqlSplit,
				httpFinance,
				encode,
				restore,
				dayResponse: summary(latency),
				rowLock: summary(locks),
				thirtyDayLoop: { elapsedMs: Number(timing.ms.toFixed(2)), wireBytes },
				lastRefresh: { ms: Number(refresh.ms.toFixed(2)), bytes: refresh.value },
			})
		);
	}
} finally {
	try {
		await sql`delete from auth."user" where email in (${sql.join(emails)})`.execute(migration);
	} finally {
		await app.close();
		await migration.destroy();
	}
}
