import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

import {
	type AdaptationFilter,
	type AdaptationView,
	type AutomationFilter,
	type AutomationView,
	availableBusiness,
	type Command,
	createGame,
	currentEconomyVersion,
	defaultFilter,
	developmentQuote,
	execute,
	type FinanceFilter,
	type FinanceView,
	freeSpace,
	type Game,
	isAdvanceReceipt,
	isGame,
	localAdaptation,
	localAutomation,
	localEvents,
	localFinance,
	localSupplies,
	outletRules,
	reconcile,
	reservedRent,
	snapshot,
	version,
	withdrawalLimit,
} from '@retail-tycoon/game-core';
import { sql } from 'kysely';
import { Pool } from 'pg';

import { createApplication } from '../src/bootstrap.js';
import { AuthService } from '../src/modules/auth/auth.service.js';
import { loadDatabaseConfig } from '../src/platform/config/config.js';
import { createDatabase } from '../src/platform/database/database.js';
import { migrateDatabase } from '../src/platform/database/migrations.js';
import { DatabaseUnavailableError } from '../src/platform/errors/transport-error.js';
import { PlatformLogger } from '../src/platform/observability/platform-logger.js';
import { adaptationV6 } from './adaptation-v6.js';
import { testAuth } from './auth-config.js';

function withoutForecasts<
	T extends Pick<
		Game,
		| 'adaptFromRevision'
		| 'forecastBasis'
		| 'forecasts'
		| 'economyVersion'
		| 'freePlay'
		| 'campaign'
		| 'marketingCents'
	>,
>({
	adaptFromRevision,
	forecastBasis,
	forecasts,
	economyVersion,
	freePlay,
	campaign,
	marketingCents,
	...old
}: T) {
	return old;
}

await test('auth enforces credential, session and ownership boundaries on PostgreSQL', async (context) => {
	const logger = new PlatformLogger();
	const migration = createDatabase(loadDatabaseConfig(process.env, 'retail_migrator'), logger);
	await migrateDatabase(migration);
	let runtime = createDatabase(loadDatabaseConfig(process.env, 'retail_runtime'), logger);
	const config = { ...testAuth, origin: 'https://retail.example.test', secure: true };
	let app = await createApplication(runtime, config, logger);
	const email = randomUUID() + '@example.test';
	const other = randomUUID() + '@example.test';
	const password = 'sufficient-length-test-password';
	context.after(async () => {
		await app.close();
		try {
			await sql`delete from auth."user" where email in (${email}, ${other})`.execute(migration);
		} finally {
			await migration.destroy();
		}
	});
	await app.listen(0, '127.0.0.1');
	let base = (await app.getUrl()) + '/internal/auth/';

	const request = (
		operation: string,
		options: {
			body?: object;
			cookie?: string;
			origin?: string;
			bridge?: string;
			owner?: string;
		} = {}
	) =>
		fetch(base + operation, {
			method: options.body ? 'POST' : 'GET',
			body: options.body ? JSON.stringify(options.body) : null,
			headers: {
				'Content-Type': 'application/json',
				'X-Auth-Bridge': options.bridge ?? config.bffSecret,
				'Origin': options.origin ?? config.origin,
				'Cookie': options.cookie ?? '',
				'X-User-Id': options.owner ?? '',
			},
		});

	assert.equal((await request('session', { bridge: 'invalid' })).status, 403);
	assert.equal((await request('account')).status, 401);
	assert.equal(
		(await request('register', { body: { email, password }, origin: 'https://other.example.test' }))
			.status,
		403
	);
	assert.equal((await request('register', { body: { email, password: 'short' } })).status, 400);
	assert.equal(
		(await request('register', { body: { email, password, emailVerified: true } })).status,
		400
	);

	const registrations = await Promise.all([
		request('register', { body: { email, password } }),
		request('register', { body: { email: '  ' + email.toUpperCase() + ' ', password } }),
	]);
	assert.deepEqual(registrations.map(({ status }) => status).sort(), [201, 409]);
	const registration = registrations.find(({ ok }) => ok);
	assert(registration);
	assert.deepEqual(await registration.json(), { user: { email, emailVerified: false } });
	const headers = registration.headers.getSetCookie();
	assert.equal(headers.length, 1);
	const [cookie] = headers;
	assert(cookie);
	assert.match(cookie, /^__Host-retail\.session_token=/u);
	assert.match(cookie, /; HttpOnly/iu);
	assert.match(cookie, /; SameSite=Lax/iu);
	assert.match(cookie, /; Secure/iu);
	assert.match(cookie, /; Path=\//iu);
	assert.match(cookie, /Max-Age=604800/iu);
	assert.doesNotMatch(cookie, /Domain=/iu);
	const sessionCookie = cookie.split(';')[0];
	assert(sessionCookie);
	assert.equal(registration.headers.get('cache-control'), 'no-store');
	for (const status of [409, 409, 409, 429]) {
		assert.equal((await request('register', { body: { email, password } })).status, status);
	}

	const stored = await sql<{ password: string }>`
		select a.password from auth.account a join auth."user" u on u.id = a."userId" where u.email = ${email}
	`.execute(migration);
	assert.equal(stored.rows.length, 1);
	assert.match(stored.rows[0]?.password ?? '', /^\$argon2id\$/u);
	const invalidSession = await request('session', {
		cookie: '__Host-retail.session_token=invalid',
	});
	assert.deepEqual(await invalidSession.json(), { user: null });
	assert.equal(
		(await request('account', { cookie: sessionCookie + '; ' + sessionCookie })).status,
		401
	);

	const expected = { user: { email, emailVerified: false } };
	assert.deepEqual(await (await request('session', { cookie: sessionCookie })).json(), expected);
	const auth = app.get(AuthService);
	const initialOwner = await auth.requireOwner(sessionCookie);
	const connect = context.mock.method(Pool.prototype, 'connect', () => {
		throw new Error('PostgreSQL connection unavailable');
	});
	try {
		await assert.rejects(auth.requireOwner(sessionCookie), DatabaseUnavailableError);
		for (const operation of ['session', 'account']) {
			const response = await request(operation, { cookie: sessionCookie });
			assert.equal(response.status, 503);
			assert.equal(response.headers.get('set-cookie'), null);
			assert.match(response.headers.get('cache-control') ?? '', /no-store/u);
			const { requestId, ...body } = (await response.json()) as Record<string, unknown>;
			assert.equal(typeof requestId, 'string');
			assert.deepEqual(body, {
				code: 'INFRASTRUCTURE_UNAVAILABLE',
				message: 'Infrastructure unavailable',
			});
		}
	} finally {
		connect.mock.restore();
	}
	for (const operation of ['session', 'account']) {
		const response = await request(operation, { cookie: sessionCookie });
		assert.equal(response.status, 200);
		assert.deepEqual(await response.json(), expected);
	}
	assert.deepEqual(await auth.requireOwner(sessionCookie), initialOwner);
	const otherRegistration = await request('register', { body: { email: other, password } });
	assert.equal(otherRegistration.status, 201);
	const otherCookie = otherRegistration.headers.getSetCookie()[0]?.split(';')[0];
	assert(otherCookie);
	const otherOwner = await app.get(AuthService).requireOwner(otherCookie);
	assert.notEqual(otherOwner.id, initialOwner.id);
	const spoofed = await request('account', { cookie: sessionCookie, owner: otherOwner.id });
	assert.deepEqual(await spoofed.json(), expected);

	const gamePath = '../../api/v1/game';
	const start = { kind: 'start' };
	const readGame = async (cookie: string) => {
		const response = await request(gamePath, { cookie });
		assert.equal(response.status, 200);
		const { game } = (await response.json()) as { game: unknown };
		assert(isGame(game));
		return game;
	};
	assert.equal((await request(gamePath)).status, 401);
	assert.equal((await request(gamePath, { body: start, owner: initialOwner.id })).status, 401);
	assert.equal(
		(await request(gamePath, { body: { ...start, userId: otherOwner.id }, cookie: sessionCookie }))
			.status,
		400
	);
	assert.deepEqual(await (await request(gamePath, { cookie: sessionCookie })).json(), {
		game: null,
	});
	const race = async (body: object) => {
		const results = await Promise.all(
			[1, 2].map(() => request(gamePath, { cookie: sessionCookie, body }))
		);
		assert.deepEqual(results.map((r) => r.status).sort(), [201, 412]);
	};
	await race(start);
	const original = await readGame(sessionCookie);
	const {
		reports,
		opening,
		rentFromRevision,
		outlets,
		expansionCents,
		rules: initialRules,
		...legacyBase
	} = withoutForecasts(original);
	const legacy = {
		...legacyBase,
		operations: [],
		format: 1,
		stock: [],
		outlet: { id: 1, type: 'kiosk', tenure: 'rented' },
	};
	await sql`update retail_tycoon.game set state=${JSON.stringify(legacy)}::jsonb where owner_id=${initialOwner.id}`.execute(
		migration
	);
	const oldInitial = await readGame(sessionCookie);
	assert.deepEqual(withoutForecasts(oldInitial), withoutForecasts(original));
	assert.equal(oldInitial.economyVersion, 1);
	const unchanged = await sql<{
		state: unknown;
	}>`select state from retail_tycoon.game where owner_id=${initialOwner.id}`.execute(migration);
	assert.deepEqual(unchanged.rows[0]?.state, legacy);
	const replace = { kind: 'replace', saveVersion: version(original) };
	assert.deepEqual(
		await (await request(gamePath, { cookie: otherCookie, owner: initialOwner.id })).json(),
		{ game: null }
	);
	assert.equal((await request(gamePath, { cookie: otherCookie, body: replace })).status, 412);
	assert.equal((await request(gamePath, { cookie: otherCookie, body: start })).status, 201);
	const independent = await readGame(otherCookie);
	assert.notEqual(original.id, independent.id);
	await migration.transaction().execute(async (trx) => {
		await sql`select owner_id from retail_tycoon.game where owner_id=${initialOwner.id} for update`.execute(
			trx
		);
		assert.equal((await request(gamePath, { cookie: sessionCookie, body: replace })).status, 503);
	});
	assert.deepEqual(await readGame(sessionCookie), oldInitial);
	await race(replace);
	let next: Game = await readGame(sessionCookie);
	assert.notEqual(next.id, original.id);
	assert.equal((await request(gamePath, { cookie: sessionCookie, body: replace })).status, 412);
	assert.deepEqual(await readGame(sessionCookie), next);
	assert.deepEqual(await readGame(otherCookie), independent);
	// Seed the exact STAGE-04 JSONB shape with an existing balance, inventory and price.
	const {
		opening: freshOpening,
		rules: freshRules,
		rentFromRevision: nextRentFromRevision,
		outlets: [{ rent, openedDay, ...kiosk }],
		expansionCents: freshExpansion,
		...freshState
	} = withoutForecasts(snapshot(next));
	const openingPosition = {
		revision: 11,
		businessCents: 996_000,
		personalCents: 1700,
		outlet: {
			...kiosk,
			stock: next.outlets[0].stock.map((row) =>
				row.productId === 'bread'
					? { ...row, quantity: 40, totalCostCents: 4000, retailCents: 137 }
					: row
			),
		},
	};
	// Set the demand seed in the opening fixture before recording any economic commands.
	const legacyV2 = {
		...freshState,
		...openingPosition,
		seed: '00000000-0000-4000-8000-000000000010',
		format: 2,
		operations: [],
	};
	await sql`update retail_tycoon.game set state=${JSON.stringify(legacyV2)}::jsonb where owner_id=${initialOwner.id}`.execute(
		migration
	);
	const storedState = async () =>
		(
			await sql<{
				state: unknown;
			}>`select state from retail_tycoon.game where owner_id=${initialOwner.id}`.execute(migration)
		).rows[0]?.state;
	const converted = {
		...withoutForecasts(next),
		seed: legacyV2.seed,
		revision: openingPosition.revision,
		businessCents: openingPosition.businessCents,
		personalCents: openingPosition.personalCents,
		outlets: [{ ...openingPosition.outlet, rent, openedDay }],
		rentFromRevision: openingPosition.revision,
		opening: openingPosition,
	};
	next = await readGame(sessionCookie);
	assert.deepEqual(withoutForecasts(next), converted);
	assert.equal(next.adaptFromRevision, openingPosition.revision);
	assert.deepEqual(await storedState(), legacyV2);

	const post = (body: object) => request(gamePath, { cookie: sessionCookie, body });
	const intent = (game: Game) => ({
		gameId: game.id,
		commandId: randomUUID(),
		revision: game.revision,
		outletId: 1,
	});
	const buy = {
		...intent(next),
		kind: 'buy',
		lines: [
			{ productId: 'bread', quantity: 100, unitCents: 100 },
			{ productId: 'milk', quantity: 10, unitCents: 120 },
		],
	} satisfies Command;
	assert.equal((await request(gamePath, { body: buy })).status, 401);
	assert.equal((await request(gamePath, { body: buy, cookie: otherCookie })).status, 412);
	assert.equal((await post({ ...buy, game: next })).status, 400);
	assert.equal((await post({ ...buy, lines: [{ ...buy.lines[0], unitCents: 1 }] })).status, 422);
	const ledger = async () =>
		(
			await sql<{
				game_id: string;
				revision: string;
				command_id: string;
				kind: string;
				day: number;
				outlet_id: number | null;
				intent: unknown;
				result: unknown;
			}>`select game_id,revision,command_id,kind,day,outlet_id,intent,result
				from retail_tycoon.ledger where owner_id=${initialOwner.id} order by revision`.execute(runtime)
		).rows;
	const rollback = async (cmd: Command) => {
		const before = await readGame(sessionCookie),
			journal = await ledger();
		// Make the INSERT wait until statement_timeout after the UPDATE.
		await migration.transaction().execute(async (trx) => {
			await sql`lock table retail_tycoon.ledger in share mode`.execute(trx);
			assert.equal((await post(cmd)).status, 503);
		});
		assert.deepEqual(await readGame(sessionCookie), before);
		assert.deepEqual(await ledger(), journal);
	};
	assert.deepEqual(await ledger(), []);
	await rollback(buy);
	assert.deepEqual(await storedState(), legacyV2);
	const commandContext = (cmd: Command) => {
		const outlet = next.outlets.find(({ id }) => id === cmd.outletId);
		return JSON.stringify({
			seed: next.seed,
			day: next.day,
			revision: cmd.revision,
			kind: cmd.kind,
			outletId: cmd.outletId,
			businessCents: next.businessCents,
			reservedRentCents: reservedRent(next),
			availableCents: availableBusiness(next),
			withdrawalLimitCents: withdrawalLimit(next),
			freeSpace: outlet && freeSpace(outlet),
			lines:
				cmd.kind === 'buy' &&
				cmd.lines.map((line) => ({
					...line,
					inStock: outlet?.stock.find(({ productId }) => productId === line.productId)?.quantity,
				})),
		});
	};
	const compete = async (cmd: Command) => {
		const results = await Promise.all([post(cmd), post({ ...cmd, commandId: randomUUID() })]);
		assert.deepEqual(results.map((r) => r.status).sort(), [201, 412], commandContext(cmd));
		const winner = (await ledger()).at(-1)?.intent as Command;
		const expectedResult = execute(next, winner);
		assert('game' in expectedResult);
		next = await readGame(sessionCookie);
		assert.deepEqual(next, expectedResult.game);
		assert.deepEqual((await ledger()).at(-1)?.result, expectedResult.effect);
		assert.deepEqual(await (await post(winner)).json(), { game: next });
		return winner;
	};
	const paid = await compete(buy);
	assert.deepEqual(withoutForecasts(next), {
		...converted,
		revision: 12,
		businessCents: 984_800,
		outlets: [
			{
				...openingPosition.outlet,
				openedDay,
				rent,
				stock: openingPosition.outlet.stock.map((row) => {
					if (row.productId === 'bread') return { ...row, quantity: 140, totalCostCents: 14_000 };
					if (row.productId === 'milk') return { ...row, quantity: 10, totalCostCents: 1200 };
					return row;
				}),
			},
		],
	});
	assert.deepEqual(await storedState(), snapshot(next));
	const firstLedger = await ledger();
	assert(firstLedger[0]);
	const { adaptationStart, ...legacyBuy } = firstLedger[0].result as { adaptationStart?: unknown };
	assert.deepEqual(
		firstLedger.map((row) => ({ ...row, result: legacyBuy })),
		[
			{
				game_id: legacyV2.id,
				revision: '12',
				command_id: paid.commandId,
				kind: 'buy',
				day: 1,
				outlet_id: 1,
				intent: paid,
				result: { kind: 'buy', cashCents: -11_200, stockCents: 11_200, quantity: 110 },
			},
		]
	);
	assert.equal((await post({ ...paid, revision: next.revision })).status, 422);
	const change = {
		...intent(next),
		kind: 'price',
		productId: 'bread',
		retailCents: 99,
	} satisfies Command;
	await compete(change);
	assert.equal(next.outlets[0].stock[0]?.retailCents, 99);
	assert.deepEqual(await (await post(paid)).json(), { game: next });
	assert.equal((await ledger()).length, 2);
	const day = { ...intent(next), kind: 'advance', day: 1 } satisfies Command;
	await rollback(day);
	const winnerDay = await compete(day);
	assert.equal(next.day, 2);
	assert.equal(next.reports.length, 1);
	assert.equal((await post({ ...day, ...intent(next) })).status, 412);
	const same = { ...intent(next), kind: 'advance', day: 2 } satisfies Command;
	const repeats = await Promise.all([post(same), post(same), post(same)]);
	for (const response of repeats) assert.equal(response.status, 201);
	next = await readGame(sessionCookie);
	assert.equal(next.day, 3);
	assert.equal(next.reports.length, 2);
	assert.deepEqual(await (await post(winnerDay)).json(), { game: next });
	assert.equal((await ledger()).length, 4);
	const financePath = (game: Game, filter: Partial<FinanceFilter> = {}) => {
		const params = new URLSearchParams({ version: version(game) });
		for (const [key, value] of Object.entries({ ...defaultFilter, ...filter }))
			params.set(key, String(value));
		return gamePath + '/finance?' + params.toString();
	};
	const finance = async (filter: Partial<FinanceFilter> = {}) => {
		const response = await request(financePath(next, filter), { cookie: sessionCookie });
		assert.equal(response.status, 200);
		return (await response.json()) as FinanceView;
	};
	const accept = async (cmd: Command) => {
		const response = await post(cmd);
		assert.equal(
			response.status,
			201,
			response.ok
				? undefined
				: (((await response.json()) as { code?: string }).code ?? 'Unknown failure') +
						' ' +
						commandContext(cmd)
		);
		next = ((await response.json()) as { game: Game }).game;
	};
	assert.equal((await request(financePath(next))).status, 401);
	assert.equal((await request(financePath(next), { cookie: otherCookie })).status, 412);
	assert.equal(
		(await request(financePath(next) + '&userId=' + otherOwner.id, { cookie: sessionCookie }))
			.status,
		400
	);
	assert.equal((await finance()).audit.status, 'limited');
	const bread = outletRules.kiosk.products.find(({ id }) => id === 'bread');
	assert(bread);
	await accept({ ...intent(next), kind: 'price', productId: bread.id, retailCents: 125 });
	// Keep bread on sale and generate enough purchases and sales to exercise pagination.
	const targetBreadStock = 140;
	for (let day = 3; day < 30; day++) {
		const outlet = next.outlets[0];
		const inStock: number | undefined = outlet.stock.find(
			({ productId }) => productId === bread.id
		)?.quantity;
		assert(inStock !== undefined);
		const quantity = Math.min(
			targetBreadStock - inStock,
			freeSpace(outlet),
			Math.floor(availableBusiness(next) / bread.costCents)
		);
		if (quantity > 0) {
			await accept({
				...intent(next),
				kind: 'buy',
				lines: [{ productId: bread.id, quantity, unitCents: bread.costCents }],
			});
		}
		await accept({ ...intent(next), kind: 'advance', day });
	}
	assert.equal(next.day, 30);
	assert(withdrawalLimit(next) >= 2);
	const writeSnapshot = async (state: object) => {
		await sql`update retail_tycoon.game set state=${JSON.stringify(state)}::jsonb
			where owner_id=${initialOwner.id}`.execute(migration);
	};
	const fixtureWithoutAdaptation = async (state: object) => {
		// These two tests construct a pre-V7 journal from commands that have no adaptive settings
		// or resets. Remove only V7 bookkeeping. Retain actual prices, reports and operation IDs.
		await migration.transaction().execute(async (trx) => {
			await sql`update retail_tycoon.ledger set result=result-'adaptationStart'-'adaptation'-'forecastEpoch'-'economyStart'
				where owner_id=${initialOwner.id} and game_id=${next.id}`.execute(trx);
			await sql`update retail_tycoon.game set state=${JSON.stringify(state)}::jsonb
				where owner_id=${initialOwner.id}`.execute(trx);
		});
	};
	const writeIntent = async (commandId: string, intentValue: object) => {
		await sql`update retail_tycoon.ledger set intent=${JSON.stringify(intentValue)}::jsonb
			where owner_id=${initialOwner.id} and game_id=${next.id} and command_id=${commandId}`.execute(
			migration
		);
	};

	await context.test(
		'keeps financial diagnostics available for a malformed purchase record',
		async () => {
			const laterBuy = (await ledger()).findLast((row) => row.kind === 'buy');
			assert(laterBuy);
			const original = laterBuy.intent as Command;
			await writeIntent(laterBuy.command_id, { ...original, lines: {} });
			try {
				await assert.rejects(
					sql`select jsonb_array_elements(intent->'lines') from retail_tycoon.ledger
				where owner_id=${initialOwner.id} and game_id=${next.id} and command_id=${laterBuy.command_id}`.execute(
						migration
					),
					{ code: '22023' }
				);
				const view = await finance({ order: 'oldest' });
				assert.equal(view.audit.status, 'mismatch');
				assert(view.audit.differences.some((row) => row.field.startsWith('operation.')));
				assert(view.operations.some((row) => row.commandId === paid.commandId));
				const excluded = await finance({ query: laterBuy.command_id });
				assert.equal(excluded.count, 0);
				assert.equal(excluded.audit.status, 'mismatch');
				assert.equal(view.current, null);
				assert.equal(view.total, null);
				assert.equal(view.period, null);
				assert.equal(view.filtered, null);
				assert.deepEqual(await readGame(sessionCookie), next);
			} finally {
				await writeIntent(laterBuy.command_id, original);
			}
		}
	);

	await context.test(
		'blocks new commands after a price-only difference without changing the save',
		async () => {
			const before = snapshot(next);
			const item = next.outlets[0].stock[0];
			assert(item);
			const stock = [
				{ ...item, retailCents: item.retailCents + 1 },
				...next.outlets[0].stock.slice(1),
			];
			const changed: ReturnType<typeof snapshot> = {
				...before,
				outlets: [{ ...before.outlets[0], stock }],
			};
			await writeSnapshot(changed);
			const existing = await ledger();
			try {
				const view = await finance();
				assert.equal(view.audit.status, 'mismatch');
				assert(
					view.audit.differences.some(
						(row) =>
							row.field === 'outlet.1.retailPrice' &&
							row.productId === item.productId &&
							row.delta === '1'
					)
				);
				const current = await readGame(sessionCookie);
				assert.equal(current.businessCents, next.businessCents);
				assert.equal(current.personalCents, next.personalCents);
				assert.deepEqual(
					current.outlets[0].stock.map((row) => row.totalCostCents),
					next.outlets[0].stock.map((row) => row.totalCostCents)
				);
				assert.deepEqual(snapshot(current), changed);
				assert.equal((await post(paid)).status, 201);
				assert.equal((await post({ ...paid, revision: next.revision })).status, 422);
				const commands: Command[] = [
					{
						...intent(next),
						kind: 'buy',
						lines: [{ productId: 'bread', quantity: 1, unitCents: 100 }],
					},
					{ ...intent(next), kind: 'price', productId: 'bread', retailCents: 127 },
					{ ...intent(next), kind: 'withdraw', outletId: null, amountCents: 1 },
					{ ...intent(next), kind: 'advance', day: next.day },
				];
				for (const cmd of commands) {
					const response = await post(cmd);
					assert.equal(response.status, 422, cmd.kind);
					assert.equal(((await response.json()) as { code: string }).code, 'inconsistent');
				}
				assert.deepEqual(await storedState(), changed);
				assert.deepEqual(await ledger(), existing);
			} finally {
				// Only the fixture can have extra rows when this test runs against the original code.
				await sql`delete from retail_tycoon.ledger where owner_id=${initialOwner.id}
				and game_id=${next.id} and revision > ${next.revision}`.execute(migration);
				await writeSnapshot(before);
			}
		}
	);
	const draw = {
		...intent(next),
		kind: 'withdraw',
		outletId: null,
		amountCents: 1,
	} satisfies Command;
	await compete(draw);
	const competingBuy = {
		...intent(next),
		kind: 'buy',
		lines: [{ productId: 'bread', quantity: 1, unitCents: 100 }],
	} satisfies Command;
	const competingDraw = { ...draw, ...intent(next), outletId: null } satisfies Command;
	const parallel = await Promise.all([post(competingBuy), post(competingDraw)]);
	assert.deepEqual(parallel.map((item) => item.status).sort(), [201, 412]);
	next = await readGame(sessionCookie);
	const closing = { ...intent(next), kind: 'advance', day: 30 } satisfies Command;
	await rollback(closing);
	const closeWinner = await compete(closing);
	assert.equal(next.reports.at(-1)?.rent?.status, 'paid');
	assert.equal(next.reports.at(-1)?.operatingCents, 30000);
	assert.deepEqual(await (await post(closeWinner)).json(), { game: next });
	const records = (await ledger()).map((row) => ({
		...row,
		commandId: row.command_id,
		outletId: row.outlet_id,
	}));
	const replay = reconcile(next, records);
	for (const filter of [
		defaultFilter,
		{ ...defaultFilter, page: 2 },
		{ ...defaultFilter, query: 'РҐР»РµР±', from: 5, to: 30, scope: 1, order: 'oldest' },
		{ ...defaultFilter, query: 'bread', page: 2 },
		{ ...defaultFilter, scope: 'business' },
		{ ...defaultFilter, query: closeWinner.commandId },
	] satisfies FinanceFilter[]) {
		assert.deepEqual(
			await finance(filter),
			localFinance(next, replay.commands, replay.audit, filter)
		);
	}
	assert((await finance({ query: 'bread' })).count > 50);
	assert.equal((await finance({ query: 'rent payment' })).filtered?.rent, '30000');
	assert.equal((await finance({ scope: 1 })).period?.withdrawn, '0');
	assert.equal((await finance({ query: "'%" })).count, 0);
	const stateBeforeTampering = JSON.stringify(snapshot(next));
	const changedCash = JSON.stringify({ ...snapshot(next), businessCents: next.businessCents + 1 });
	await sql`update retail_tycoon.game set state=${changedCash}::jsonb where owner_id=${initialOwner.id}`.execute(
		migration
	);
	assert.equal((await finance({ query: 'missing-product' })).audit.status, 'mismatch');
	assert(
		(await finance()).audit.differences.some(
			(row) => row.field === 'businessCents' && row.delta === '1'
		)
	);
	await sql`update retail_tycoon.game set state=${stateBeforeTampering}::jsonb where owner_id=${initialOwner.id}`.execute(
		migration
	);

	const outage = context.mock.method(Pool.prototype, 'connect', () => {
		throw new Error('unavailable');
	});
	try {
		assert.equal((await request(financePath(next), { cookie: sessionCookie })).status, 503);
		assert.equal((await post(paid)).status, 503);
	} finally {
		outage.mock.restore();
	}
	assert.deepEqual(await readGame(sessionCookie), next);
	const journalBeforeRestart = await ledger();
	const restart = async () => {
		await app.close();
		runtime = createDatabase(loadDatabaseConfig(process.env, 'retail_runtime'), logger);
		app = await createApplication(runtime, config, logger);
		await app.listen(0, '127.0.0.1');
		base = (await app.getUrl()) + '/internal/auth/';
	};
	await restart();
	assert.deepEqual(await readGame(sessionCookie), next);
	assert.deepEqual(await ledger(), journalBeforeRestart);
	assert.equal((await finance()).total?.rent, '30000');

	await context.test(
		'continues a V4 journal through both developments and reconciles SQL by store after restart',
		async () => {
			for (const product of outletRules.kiosk.products) {
				await accept({
					...intent(next),
					kind: 'price',
					productId: product.id,
					retailCents: Math.round(product.marketCents + product.costCents / 2),
				});
			}
			while (developmentQuote(next, 'upgrade', 1).error) {
				assert(next.day < 100, 'The kiosk can earn enough within the campaign');
				let space = freeSpace(next.outlets[0]);
				const lines = outletRules.kiosk.products.flatMap((product) => {
					const current =
						next.outlets[0].stock.find((item) => item.productId === product.id)?.quantity ?? 0;
					const quantity = Math.max(0, Math.min(space, 2 * product.baseDemand - current));
					space -= quantity;
					return quantity > 0
						? [{ productId: product.id, quantity, unitCents: product.costCents }]
						: [];
				});
				if (lines.length) await accept({ ...intent(next), kind: 'buy', lines });
				await accept({ ...intent(next), kind: 'advance', day: next.day });
			}
			const {
				outlets: [first],
				rules,
				expansionCents,
				...state
			} = withoutForecasts(snapshot(next));
			const { openedDay, ...outlet } = first;
			const old = { ...state, format: 4, outlet };
			await fixtureWithoutAdaptation(old);
			const historical = await ledger();
			const migrated = await readGame(sessionCookie);
			assert.deepEqual(withoutForecasts(migrated), withoutForecasts(next));
			assert.equal(migrated.adaptFromRevision, next.revision);
			next = migrated;
			assert.deepEqual(await storedState(), old);
			const unlisted = await post({
				...intent(next),
				kind: 'buy',
				lines: [{ productId: 'eggs', quantity: 1, unitCents: 200 }],
			});
			assert.equal(unlisted.status, 422);
			assert.equal(((await unlisted.json()) as { code: string }).code, 'product');
			assert.deepEqual(await storedState(), old);
			const upgrade = { ...intent(next), kind: 'upgrade' } satisfies Command;
			assert.equal((await request(gamePath, { body: upgrade, cookie: otherCookie })).status, 412);
			await rollback(upgrade);
			await compete(upgrade);
			assert.equal(next.stage, 'store');
			assert.deepEqual(next.outlets[0].stock.slice(0, 14), first.stock);
			await accept({ ...intent(next), outletId: null, kind: 'advance', day: next.day });

			const open = { ...intent(next), outletId: 2, kind: 'open' } satisfies Command;
			await rollback(open);
			await compete(open);
			assert.equal(next.stage, 'chain');
			assert.equal(next.outlets[1]?.rent.nextDay, next.day + 29);
			const order = {
				...intent(next),
				kind: 'buy',
				lines: [{ productId: 'bread', quantity: 100, unitCents: 100 }],
			} satisfies Command;
			assert.equal((await post({ ...order, outletId: 3 })).status, 422);
			const orders = [order, { ...order, commandId: randomUUID(), outletId: 2 }];
			const statuses = await Promise.all(orders.map(post));
			assert.deepEqual(statuses.map((response) => response.status).sort(), [201, 412]);
			next = await readGame(sessionCookie);
			const rejected = orders[statuses.findIndex(({ status }) => status === 412)];
			assert(rejected);
			await accept({ ...rejected, ...intent(next), outletId: rejected.outletId });
			const closing = {
				...intent(next),
				outletId: null,
				kind: 'advance',
				day: next.day,
			} satisfies Command;
			await rollback(closing);
			await accept(closing);
			assert.equal(next.revision, closing.revision + 1);
			assert.deepEqual(
				next.reports.at(-1)?.outlets?.map(({ outletId }) => outletId),
				[1, 2]
			);

			const records = await ledger();
			assert.deepEqual(records.slice(0, historical.length), historical);
			const restored = reconcile(
				next,
				records.map((row) => ({
					commandId: row.command_id,
					revision: row.revision,
					day: row.day,
					outletId: row.outlet_id,
					kind: row.kind,
					intent: row.intent,
					result: row.result,
				}))
			);
			assert.equal(restored.audit.status, 'limited');
			for (const filter of [
				defaultFilter,
				{ ...defaultFilter, scope: 1 },
				{ ...defaultFilter, scope: 2 },
				{ ...defaultFilter, scope: 'business' },
				{ ...defaultFilter, query: closing.commandId },
				{ ...defaultFilter, scope: 2, type: 'open' },
			] satisfies FinanceFilter[]) {
				assert.deepEqual(
					await finance(filter),
					localFinance(next, restored.commands, restored.audit, filter)
				);
			}
			assert.equal((await finance({ scope: 1 })).period?.expansion, '300000');
			assert.equal((await finance({ scope: 2 })).period?.expansion, '500000');
			assert.equal((await finance()).total?.expansion, '800000');

			const before = snapshot(next);
			const altered = structuredClone(before);
			const a = altered.outlets[0].stock[0];
			const b = altered.outlets[1]?.stock[0];
			assert(a && b && b.quantity >= 10);
			a.quantity += 10;
			a.totalCostCents += 1000;
			b.quantity -= 10;
			b.totalCostCents -= 1000;
			await writeSnapshot(altered);
			const mismatch = await finance();
			assert.equal(mismatch.total, null);
			assert.deepEqual(
				mismatch.audit.differences.map(({ field }) => field),
				[
					'outlet.1.stockQuantity',
					'outlet.1.stockCost',
					'outlet.2.stockQuantity',
					'outlet.2.stockCost',
				]
			);
			assert.equal(
				(await post({ ...intent(next), kind: 'price', productId: 'bread', retailCents: 140 }))
					.status,
				422
			);
			assert.deepEqual(await ledger(), records);
			await writeSnapshot(before);
			await restart();
			assert.deepEqual(await readGame(sessionCookie), next);
			assert.equal((await finance({ scope: 2 })).audit.status, 'limited');
			assert.deepEqual(await ledger(), records);
		}
	);

	await context.test(
		'continues V5 with atomic rules, linked SQL purchases and paged history across restarts',
		async () => {
			const { rules, ...state } = withoutForecasts(snapshot(next));
			assert.deepEqual(rules, []);
			const v5 = { ...state, format: 5 };
			const pastDay = await finance({ query: winnerDay.commandId });
			await fixtureWithoutAdaptation(v5);
			const previous = await ledger();
			const migrated = await readGame(sessionCookie);
			assert.deepEqual(withoutForecasts(migrated), withoutForecasts(next));
			assert.equal(migrated.adaptFromRevision, next.revision);
			next = migrated;

			const all: AutomationFilter = { scope: 'all', result: 'all', page: 1 };
			const historyPath = (filter: AutomationFilter) =>
				gamePath +
				'/automation?' +
				new URLSearchParams({
					version: version(next),
					scope: String(filter.scope),
					result: filter.result,
					page: String(filter.page),
				}).toString();
			const history = async (filter: AutomationFilter = all) => {
				const response = await request(historyPath(filter), { cookie: sessionCookie });
				assert.equal(response.status, 200);
				return (await response.json()) as AutomationView;
			};
			const oldPath = historyPath(all);
			assert.equal((await request(oldPath)).status, 401);
			assert.equal((await request(oldPath, { cookie: otherCookie })).status, 412);
			assert.equal((await request(oldPath + '&extra=1', { cookie: sessionCookie })).status, 400);
			assert.equal((await history()).count, 0);

			const rule = (outletId: number, productId: string) =>
				({
					...intent(next),
					outletId,
					kind: 'rule',
					productId,
					threshold: 1500,
					quantity: 1,
					enabled: true,
					maxUnitCents: outletId === 1 && productId === 'bun' ? 49 : null,
					maxBudgetCents: null,
				}) satisfies Command;
			const first = rule(1, 'bread');
			assert.equal((await request(gamePath, { body: first })).status, 401);
			assert.equal((await request(gamePath, { body: first, cookie: otherCookie })).status, 412);
			assert.equal((await post({ ...first, enabled: 'yes' })).status, 400);
			assert.equal((await post({ ...first, quantity: 0 })).status, 422);
			await rollback(first);
			assert.deepEqual(await storedState(), v5);
			assert.deepEqual(await ledger(), previous);

			// Either lock winner is valid, but it must be the sole committed command.
			const racePair = async (a: Command, b: Command) => {
				const responses = await Promise.all([post(a), post(b)]);
				assert.deepEqual(responses.map((r) => r.status).sort(), [201, 412]);
				const winner = responses[0].status === 201 ? a : b;
				const result = execute(next, winner);
				assert('game' in result);
				next = await readGame(sessionCookie);
				assert.deepEqual(next, result.game);
				assert.deepEqual((await ledger()).at(-1)?.intent, winner);
				assert.deepEqual(await (await post(winner)).json(), { game: next });
				return winner;
			};
			const winner = await racePair(first, { ...first, commandId: randomUUID(), quantity: 2 });
			assert.equal(next.rules.length, 1);
			assert.equal(
				(await post({ ...first, commandId: winner.commandId, quantity: 3 })).status,
				422
			);
			assert.equal((await request(oldPath, { cookie: sessionCookie })).status, 412);
			// Configure in reverse outlet order; a skipped bun leaves an ordinal gap before the next buy.
			for (const outletId of [2, 1]) {
				for (const { id } of outletRules.store.products) await accept(rule(outletId, id));
			}
			assert.equal(next.rules.length, 40);
			assert.deepEqual(
				{ ...withoutForecasts(snapshot(next)), rules: [], revision: state.revision },
				{ ...state, rules: [] }
			);
			assert.equal((await finance({ query: winner.commandId })).count, 0);
			assert.deepEqual(
				(await finance({ query: winnerDay.commandId })).operations,
				pastDay.operations
			);
			const before = await ledger();
			assert.deepEqual(before.slice(0, previous.length), previous);
			assert.equal(before.length, previous.length + 41);

			const close = () =>
				({ ...intent(next), outletId: null, kind: 'advance', day: next.day }) satisfies Command;
			const day = close();
			const cash = next.businessCents;
			await rollback(day);
			const duplicates = await Promise.all([post(day), post(day)]);
			assert.deepEqual(
				duplicates.map((response) => response.status),
				[201, 201]
			);
			next = await readGame(sessionCookie);
			const report = next.reports.at(-1);
			assert(report?.automation);
			assert.equal(report.automation.checked, 40);
			assert.equal(report.automation.purchased, 39);
			assert.equal(report.automation.skipped, 1);
			const expected =
				outletRules.store.products.reduce((total, p) => total + 2 * p.costCents, 0) - 50;
			assert.equal(report.automation.totalCents, expected);
			assert.equal(
				next.businessCents,
				cash + report.revenueCents - (report.operatingCents ?? 0) - expected
			);
			assert.equal(next.revision, day.revision + 1);
			const records = await ledger();
			assert.equal(records.length, before.length + 1);
			assert.deepEqual(records.at(-1)?.intent, day);

			const replay = reconcile(
				next,
				records.map((row) => ({ ...row, commandId: row.command_id, outletId: row.outlet_id }))
			);
			assert.equal(replay.audit.status, 'limited');
			for (const filter of [
				all,
				{ ...all, page: 2 },
				{ ...all, scope: 2, result: 'purchased' },
				{ ...all, scope: 1, result: 'skipped' },
			] satisfies AutomationFilter[]) {
				assert.deepEqual(
					await history(filter),
					localAutomation(next, replay.commands, replay.audit, filter)
				);
			}
			const skipped = await history({ ...all, result: 'skipped' });
			assert.equal(skipped.count, 1);
			assert.equal(skipped.entries[0]?.reason, 'price');
			assert.equal(skipped.entries[0].operationId, null);
			const purchases = {
				...defaultFilter,
				type: 'buy',
				query: day.commandId,
				order: 'oldest',
			} satisfies FinanceFilter;
			for (const filter of [
				purchases,
				{ ...purchases, page: 2 },
				{ ...purchases, scope: 1 },
				{ ...purchases, scope: 2, query: 'Хлеб', from: day.day },
				{ ...defaultFilter, query: day.commandId, order: 'oldest' },
			] satisfies FinanceFilter[]) {
				assert.deepEqual(
					await finance(filter),
					localFinance(next, replay.commands, replay.audit, filter)
				);
			}
			const second = await finance({ ...purchases, page: 2 });
			assert.equal(second.operations.length, 14);
			assert.equal(second.filtered?.purchased, String(expected));
			assert.equal(second.filtered.net, '0');
			for (const order of [-40, -4]) {
				const id = day.commandId + ':' + String(order);
				const linked = await finance({ query: id });
				assert.equal(linked.count, 1);
				assert.equal(linked.operations[0]?.id, id);
				assert.equal(linked.operations[0].source, 'automation');
			}
			assert.equal((await finance({ query: day.commandId + ':-39' })).count, 0);

			const disable = { ...rule(1, 'bread'), enabled: false };
			const competingDay = close();
			const chosen = await racePair(disable, competingDay);
			await accept({
				...(chosen.kind === 'advance' ? disable : competingDay),
				revision: next.revision,
				commandId: randomUUID(),
			});
			assert.deepEqual(next.reports.at(-2), report);
			const currentHistory = await history();
			const currentRecords = await ledger();
			await restart();
			assert.deepEqual(await readGame(sessionCookie), next);
			assert.deepEqual(await ledger(), currentRecords);
			assert.deepEqual(await history(), currentHistory);
			assert.deepEqual((await finance({ ...purchases, page: 2 })).operations, second.operations);
			assert.deepEqual(await (await post(day)).json(), { game: next });

			await sql`update retail_tycoon.ledger set result=jsonb_set(result,'{automation,0,quantity}','2'::jsonb)
				where owner_id=${initialOwner.id} and command_id=${day.commandId}`.execute(migration);
			try {
				assert.equal((await history()).audit.status, 'mismatch');
				assert.equal((await finance()).total, null);
				for (const cmd of [close(), rule(2, 'bread')]) {
					const rejected = await post(cmd);
					assert.equal(rejected.status, 422);
					assert.equal(((await rejected.json()) as { code: string }).code, 'inconsistent');
				}
				assert.deepEqual(await storedState(), snapshot(next));
			} finally {
				await sql`update retail_tycoon.ledger set result=${JSON.stringify(records.at(-1)?.result)}::jsonb
				where owner_id=${initialOwner.id} and command_id=${day.commandId}`.execute(migration);
			}
			assert.deepEqual(await ledger(), currentRecords);
		}
	);

	await writeIntent(paid.commandId, { ...paid, lines: {} });
	assert.equal((await finance()).audit.status, 'mismatch');
	assert.equal((await post({ kind: 'replace', saveVersion: version(independent) })).status, 412);
	assert.equal((await post({ kind: 'replace', saveVersion: version(next) })).status, 201);
	assert.equal((await post(paid)).status, 412);
	assert.deepEqual(await ledger(), []);
	assert.deepEqual(await readGame(otherCookie), independent);
	await context.test(
		'settles simultaneous store rents in one atomic, replayable HTTP command',
		async () => {
			const fresh = await readGame(sessionCookie);
			assert.deepEqual(fresh.rules, []);
			const {
				outlets: [{ rent, openedDay, ...outlet }],
				opening,
				rules,
				expansionCents,
				rentFromRevision,
				...state
			} = withoutForecasts(snapshot(fresh));
			// A fixed V2 opening and real orders make day 60 affordable but leave cash for only one day 90 payment.
			await writeSnapshot({
				...state,
				format: 2,
				seed: '00000000-0000-4000-8000-000000000001',
				outlet,
				businessCents: 900_000,
				operations: [],
			});
			next = await readGame(sessionCookie);
			const closeDay = () =>
				({ ...intent(next), kind: 'advance', day: next.day, outletId: null }) as const;
			const replenish = async () => {
				const lines = outletRules.kiosk.products.flatMap((product) => {
					const row = next.outlets[0].stock.find((slot) => slot.productId === product.id);
					assert(row);
					const quantity = 2 * product.baseDemand - row.quantity;
					return quantity > 0
						? [{ productId: product.id, unitCents: product.costCents, quantity }]
						: [];
				});
				if (lines.length) await accept({ ...intent(next), kind: 'buy', lines });
			};
			for (const product of outletRules.kiosk.products) {
				await accept({
					...intent(next),
					kind: 'price',
					productId: product.id,
					retailCents: Math.round(product.marketCents + product.costCents / 2),
				});
			}
			while (next.day < 31) {
				await replenish();
				await accept(closeDay());
			}
			await accept({ ...intent(next), kind: 'upgrade' });
			await accept({ ...intent(next), kind: 'open', outletId: 2 });
			while (next.day < 60) await accept(closeDay());
			for (const outletId of [1, 2]) {
				await accept({
					...intent(next),
					kind: 'buy',
					outletId,
					lines: [{ productId: 'bread', quantity: 120, unitCents: 100 }],
				});
			}

			const verifyDay = async (
				day: number,
				expected: { status: Game['status']; sold: [number, number]; rent: [number, number] }
			) => {
				assert.equal(next.day, day);
				assert.deepEqual(
					next.outlets.map(({ rent }) => rent.nextDay),
					[day, day]
				);
				const closing = closeDay();
				const before = next;
				const beforeLedger = await ledger();
				await rollback(closing);
				await accept(closing);
				assert.equal(next.status, expected.status);
				assert.equal(next.revision, before.revision + 1);
				assert.equal(next.day, expected.status === 'active' ? day + 1 : day);
				const report = next.reports.at(-1);
				assert(report?.outlets);
				assert.equal(report.day, day);
				const paid = expected.rent[0] + expected.rent[1];
				assert.equal(report.operatingCents, paid);
				assert.equal(next.businessCents, before.businessCents + report.revenueCents - paid);
				assert.deepEqual(
					report.outlets.map(({ outletId, sold, rent }) => [outletId, sold, rent?.status]),
					[
						[1, expected.sold[0], 'paid'],
						[2, expected.sold[1], expected.rent[1] ? 'paid' : 'unpaid'],
					]
				);
				const records = await ledger();
				assert.equal(records.length, beforeLedger.length + 1);
				assert.equal(records.at(-1)?.outlet_id, null);
				assert.deepEqual(await (await post(closing)).json(), { game: next });
				assert.deepEqual(await ledger(), records);

				const filter = { from: day, to: day, query: closing.commandId };
				const overall = await finance(filter);
				assert.equal(overall.audit.status, 'limited');
				assert(overall.period);
				assert.equal(overall.period.rent, String(paid));
				assert.equal(overall.period.revenue, String(report.revenueCents));
				const byStore: FinanceView[] = [];
				for (const [index, store] of report.outlets.entries()) {
					const view = await finance({ ...filter, scope: store.outletId });
					byStore.push(view);
					assert(view.period);
					const rent = expected.rent[index] ?? 0;
					const payment = view.operations.find(
						(row) => row.type === 'rent' || row.type === 'unpaid'
					);
					assert(payment);
					assert.equal(payment.type, rent ? 'rent' : 'unpaid');
					assert.equal(payment.outflow, rent);
					assert.equal(payment.requiredCents, 90_000);
					assert.equal(view.period.rent, String(rent));
					assert.equal(view.period.revenue, String(store.revenueCents));
					assert(view.operations.some((row) => row.type === 'sale' && row.quantity === store.sold));
					assert(
						view.operations.every(
							(row) => row.outletId === store.outletId && row.commandId === closing.commandId
						)
					);
				}
				await restart();
				assert.deepEqual(await readGame(sessionCookie), next);
				assert.deepEqual(await ledger(), records);
				assert.deepEqual(await finance(filter), overall);
				assert.deepEqual(await finance({ ...filter, scope: 1 }), byStore[0]);
				assert.deepEqual(await finance({ ...filter, scope: 2 }), byStore[1]);
				assert.deepEqual(await (await post(closing)).json(), { game: next });
				assert.deepEqual(await ledger(), records);
			};

			await verifyDay(60, { status: 'active', sold: [17, 25], rent: [90_000, 90_000] });
			// Keep bread stocked until the next simultaneous payment to verify both stores' sales again.
			for (const outletId of [1, 2])
				await accept({
					...intent(next),
					kind: 'price',
					outletId,
					productId: 'bread',
					retailCents: 1000,
				});
			while (next.day < 90) await accept(closeDay());
			for (const outletId of [1, 2])
				await accept({
					...intent(next),
					kind: 'price',
					outletId,
					productId: 'bread',
					retailCents: 125,
				});
			await verifyDay(90, { status: 'bankrupt', sold: [22, 16], rent: [90_000, 0] });
			assert.equal(next.businessCents, 1175);
			assert.equal((await finance()).total?.rent, '300000');
			assert.equal((await finance({ scope: 1 })).period?.rent, '210000');
			assert.equal((await finance({ scope: 2 })).period?.rent, '90000');
		}
	);

	await context.test('rejects a purchase above available capacity without a write', async () => {
		assert.equal((await post({ kind: 'replace', saveVersion: version(next) })).status, 201);
		const fresh = await readGame(sessionCookie);
		assert.deepEqual(await ledger(), []);
		const quantity = legacyV2.outlet.capacity - 22;
		const stock = legacyV2.outlet.stock.map((row) => {
			return row.productId === bread.id
				? { ...row, quantity, totalCostCents: quantity * bread.costCents }
				: row;
		});
		await writeSnapshot({
			...legacyV2,
			id: fresh.id,
			revision: fresh.revision,
			outlet: { ...legacyV2.outlet, stock },
		});
		next = await readGame(sessionCookie);
		assert.equal(freeSpace(next.outlets[0]), 22);
		const before = next;
		const stored = await storedState();
		const journal = await ledger();
		const purchase = (quantity: number): Command => ({
			...intent(next),
			kind: 'buy',
			lines: [{ productId: bread.id, quantity, unitCents: bread.costCents }],
		});
		const rejected = await post(purchase(25));
		assert.equal(rejected.status, 422);
		assert.equal(((await rejected.json()) as { code: string }).code, 'capacity');
		assert.deepEqual(await readGame(sessionCookie), before);
		assert.deepEqual(await storedState(), stored);
		assert.deepEqual(await ledger(), journal);

		const accepted = purchase(22);
		await accept(accepted);
		assert.equal(freeSpace(next.outlets[0]), 0);
		assert.equal(next.revision, before.revision + 1);
		assert.equal(next.businessCents, before.businessCents - 22 * bread.costCents);
		const recorded = await ledger();
		assert.equal(recorded.length, journal.length + 1);
		assert.deepEqual(recorded.at(-1)?.intent, accepted);
	});

	await context.test(
		'rolls back purchases, sales and rent together, then accepts the same day once',
		async () => {
			assert.equal((await post({ kind: 'replace', saveVersion: version(next) })).status, 201);
			const fresh = await readGame(sessionCookie);
			await writeSnapshot(snapshot(createGame(fresh.id, legacyV2.seed, 2)));
			next = await readGame(sessionCookie);
			while (next.day < 30)
				await accept({ ...intent(next), outletId: null, kind: 'advance', day: next.day });
			await accept({
				...intent(next),
				kind: 'rule',
				productId: 'bread',
				enabled: true,
				threshold: 30,
				quantity: 100,
				maxUnitCents: 100,
				maxBudgetCents: 10_000,
			});
			const day = { ...intent(next), outletId: null, kind: 'advance', day: 30 } satisfies Command;
			const before = next;
			await rollback(day);
			await accept(day);
			assert.equal(next.revision, before.revision + 1);
			const report = next.reports.at(-1);
			assert(report && report.sold > 0);
			assert.equal(report.rent?.status, 'paid');
			assert.equal(report.automation?.totalCents, 10_000);
			assert.equal(
				next.businessCents,
				before.businessCents - 10_000 + report.revenueCents - 30_000
			);
			assert.equal(report.netCents, report.grossCents - 30_000);
			assert.deepEqual(await (await post(day)).json(), { game: next });
			const period = await finance({ from: 30, to: 30, order: 'oldest' });
			assert.deepEqual(
				period.operations.map((row) => row.type),
				['buy', 'sale', 'rent', 'advance']
			);
			assert.equal(period.filtered?.net, String(report.netCents));
			assert.equal(period.filtered.outflow, '40000');
		}
	);

	await context.test(
		'keeps V6 fixed history and atomically advances forecasts or resets them',
		async () => {
			assert.equal((await post({ kind: 'replace', saveVersion: version(next) })).status, 201);
			const fresh = await readGame(sessionCookie);
			const old = adaptationV6(fresh.id, randomUUID(), randomUUID());
			await writeSnapshot(old.state);
			for (const { intent, result, revision } of old.ledger) {
				await sql`insert into retail_tycoon.ledger
				(owner_id,game_id,revision,command_id,day,outlet_id,kind,intent,result)
				values (${initialOwner.id},${fresh.id},${revision},${intent.commandId},1,${intent.outletId},
					${intent.kind},${JSON.stringify(intent)}::jsonb,${JSON.stringify(result)}::jsonb)`.execute(
					migration
				);
			}
			next = await readGame(sessionCookie);
			const breadForecast = () => {
				const point = next.forecasts
					.find(({ outletId }) => outletId === 1)
					?.products.find(({ productId }) => productId === 'bread');
				assert(point);
				return point;
			};
			const path = ({ outletId, productId, page }: AdaptationFilter) =>
				gamePath +
				'/adaptation?' +
				new URLSearchParams({
					version: version(next),
					outletId: String(outletId),
					productId,
					page: String(page),
				}).toString();
			const filter: AdaptationFilter = { outletId: 1, productId: 'bread', page: 1 };
			const view = async (settings = filter) => {
				const result = await request(path(settings), { cookie: sessionCookie });
				assert.equal(result.status, 200);
				return (await result.json()) as AdaptationView;
			};
			assert.equal(breadForecast().forecastScaled, 120000);
			assert.equal(breadForecast().count, 0);
			assert.deepEqual(next.reports, [old.report]);
			assert.deepEqual(await storedState(), old.state);
			assert.equal((await request(path(filter))).status, 401);
			assert.equal((await request(path(filter), { cookie: otherCookie })).status, 412);
			assert.equal(
				(await request(path(filter) + '&page=0', { cookie: sessionCookie })).status,
				400
			);
			assert.equal((await view({ ...filter, outletId: 2 })).count, 0);
			assert.equal(
				(await view()).entries.some((entry) => entry.type === 'observation'),
				false
			);
			const oldEffect = await finance({ query: old.operationId });
			assert.equal(oldEffect.operations[0]?.quantity, 10);
			const stalePath = path(filter);
			const history = await ledger();
			const close = () =>
				({ ...intent(next), outletId: null, kind: 'advance', day: next.day }) satisfies Command;
			const reset = () => ({ ...intent(next), kind: 'reset-adaptation' }) satisfies Command;
			const reject = await post({ ...reset(), outletId: 2 });
			assert.equal(reject.status, 422);
			await accept(close());
			assert.equal((await request(stalePath, { cookie: sessionCookie })).status, 412);
			assert.equal(breadForecast().count, 1);
			assert.equal(breadForecast().forecastScaled, 118000);
			assert.deepEqual(breadForecast().last, {
				day: 2,
				previousScaled: 120000,
				demand: 11,
				sold: 10,
			});
			await accept({
				...intent(next),
				kind: 'rule',
				productId: 'bread',
				threshold: 30,
				quantity: 10,
				enabled: true,
				maxUnitCents: 100,
				maxBudgetCents: null,
				mode: 'adaptive',
				coverageDays: 3,
			});
			const day = close();
			await accept(day);
			assert.equal(breadForecast().forecastScaled, 112400);
			const purchaseId = day.commandId + ':-40';
			const projected = await finance({ query: purchaseId });
			assert.equal(projected.count, 1);
			const purchase = projected.operations[0];
			assert(purchase);
			assert.equal(purchase.quantity, 36);
			assert.equal(purchase.outflow, 3600);
			assert.equal(purchase.inventoryCents, 3600);
			assert.equal(purchase.source, 'automation');
			assert.equal(projected.filtered?.net, '0');
			const observation = (await view()).entries.find(
				(entry) => entry.day === 3 && entry.type === 'observation'
			);
			assert(observation?.type === 'observation');
			assert.equal(observation.previousScaled, 118000);
			assert.equal(observation.nextScaled, 112400);
			assert.equal(observation.demand, 9);
			assert(observation.decision);
			assert.equal(observation.decision.operationId, purchaseId);
			assert.equal(observation.decision.adaptive?.forecastScaled, 118000);
			assert.equal(observation.decision.adaptive.targetStock, 36);
			assert.equal(
				(await view({ ...filter, productId: 'bun' })).entries.some(
					(entry) => entry.productId !== 'bun'
				),
				false
			);
			while (next.day < 30) await accept(close());
			const before = next;
			const finalDay = close();
			const switchEpoch = reset();
			await rollback(finalDay);
			await rollback(switchEpoch);
			assert.deepEqual(await readGame(sessionCookie), before);
			const race = await Promise.all([post(finalDay), post(switchEpoch)]);
			assert.deepEqual(race.map(({ status }) => status).sort(), [201, 412]);
			next = await readGame(sessionCookie);
			assert.equal(next.revision, before.revision + 1);
			if (race[0].ok) {
				assert.equal(next.day, 31);
				assert.equal(breadForecast().count, 29);
				await accept(reset());
			} else {
				assert.equal(next.day, 30);
				assert.equal(breadForecast().count, 0);
				await accept(close());
				await accept(reset());
			}
			assert.equal(next.day, 31);
			assert.equal(breadForecast().forecastScaled, 120000);
			assert.equal(breadForecast().count, 0);
			assert.deepEqual(next.rules, before.rules);
			assert.equal(next.reports.at(-1)?.rent?.status, 'paid');
			const rows = await ledger();
			assert.deepEqual(rows.slice(0, history.length), history);
			const resetRecord = rows.at(-1);
			assert(resetRecord?.kind === 'reset-adaptation');
			assert.deepEqual(await (await post(resetRecord.intent as Command)).json(), { game: next });
			assert.deepEqual(await ledger(), rows);
			assert.equal((await finance({ query: resetRecord.command_id })).count, 0);
			assert.deepEqual((await finance({ query: purchaseId })).operations, projected.operations);
			assert.deepEqual(
				(await finance({ query: old.operationId })).operations,
				oldEffect.operations
			);
			const audit = reconcile(
				next,
				rows.map((row) => ({ ...row, commandId: row.command_id, outletId: row.outlet_id }))
			);
			assert.equal(audit.audit.status, 'balanced');
			const first = await view();
			const second = await view({ ...filter, page: 2 });
			assert.equal(first.entries.length, 25);
			assert.equal(second.count, first.count);
			assert.equal(first.entries.length + second.entries.length, first.count);
			assert.deepEqual(first, localAdaptation(next, audit.commands, audit.audit, filter));
			assert.deepEqual(
				second,
				localAdaptation(next, audit.commands, audit.audit, { ...filter, page: 2 })
			);
			assert.equal(
				new Set(first.entries.concat(second.entries).map(({ id }) => id)).size,
				first.count
			);
			assert.equal(first.entries[0]?.type, 'reset');
			assert.equal(
				second.entries.some((entry) => entry.day === 1),
				false
			);
			await restart();
			assert.deepEqual(await readGame(sessionCookie), next);
			assert.deepEqual(await view(), first);

			const target = rows.find((row) => row.command_id === day.commandId);
			assert(target);
			await sql`update retail_tycoon.ledger
			set result=jsonb_set(result,'{adaptation,0,updates,0,0}','118001'::jsonb)
			where owner_id=${initialOwner.id} and command_id=${day.commandId}`.execute(migration);
			try {
				const mismatch = await view();
				assert.equal(mismatch.audit.status, 'mismatch');
				assert(mismatch.entries.every((entry) => entry.day < 3));
				assert.equal((await finance()).total, null);
				const response = await post(reset());
				assert.equal(response.status, 422);
				assert.equal(((await response.json()) as { code: string }).code, 'inconsistent');
			} finally {
				await sql`update retail_tycoon.ledger set result=${JSON.stringify(target.result)}::jsonb
				where owner_id=${initialOwner.id} and command_id=${day.commandId}`.execute(migration);
			}
			assert.deepEqual(await ledger(), rows);
		}
	);

	await context.test(
		'commits a compact batch step once and rejects a concurrent distinct step',
		async () => {
			const stepPath = gamePath + '/advance-step';
			const advance = () =>
				({ ...intent(next), outletId: null, kind: 'advance', day: next.day }) satisfies Command;
			const step = (body: Command) => request(stepPath, { cookie: sessionCookie, body });
			const before = next;
			const cmd = advance();
			assert.equal((await request(stepPath, { body: cmd })).status, 401);
			assert.equal((await request(stepPath, { body: cmd, cookie: otherCookie })).status, 412);
			const journalBefore = await ledger();
			const same = await Promise.all([step(cmd), step(cmd)]);
			assert(same.every((value) => value.status === 201));
			const compact = (await same[0].json()) as { receipt: unknown };
			assert(!Object.hasOwn(compact, 'game'));
			assert(isAdvanceReceipt(compact.receipt));
			assert.equal(compact.receipt.day, cmd.day);
			assert.deepEqual(await same[1].json(), compact);
			next = await readGame(sessionCookie);
			assert.equal(next.day, before.day + 1);
			assert.equal(next.revision, before.revision + 1);
			assert.equal((await ledger()).length, journalBefore.length + 1);
			assert.equal((await ledger()).at(-1)?.command_id, cmd.commandId);
			assert.equal((await step({ ...cmd, day: cmd.day + 1 })).status, 422);
			const nextCommand = advance();
			const rivals = await Promise.all([
				step(nextCommand),
				step({ ...nextCommand, commandId: randomUUID() }),
			]);
			assert.deepEqual(rivals.map((response) => response.status).sort(), [201, 412]);
			next = await readGame(sessionCookie);
			assert.equal(next.day, before.day + 2);
			assert.equal(next.revision, before.revision + 2);
			const duplicate = await step(cmd);
			assert.equal(duplicate.status, 201);
			const retried = ((await duplicate.json()) as { receipt: unknown }).receipt;
			assert(isAdvanceReceipt(retried));
			assert.deepEqual(retried, {
				...compact.receipt,
				currentRevision: next.revision,
				currentDay: next.day,
				status: next.status,
			});
			assert.equal((await ledger()).length, journalBefore.length + 2);
		}
	);

	await context.test(
		'continues a genuine V7 terminal history past day 365 without changing the result',
		async () => {
			assert.equal((await post({ kind: 'replace', saveVersion: version(next) })).status, 201);
			const fresh = await readGame(sessionCookie);
			let prior = createGame(fresh.id, legacyV2.seed, 1);
			const history = [];
			while (prior.status === 'active') {
				const cmd = {
					...intent(prior),
					kind: 'advance',
					outletId: null,
					day: prior.day,
				} satisfies Command;
				const outcome = execute(prior, cmd);
				assert('game' in outcome);
				assert(!Object.hasOwn(outcome.effect, 'economyStart'));
				history.push({
					revision: outcome.game.revision,
					command_id: cmd.commandId,
					day: cmd.day,
					kind: cmd.kind,
					intent: cmd,
					result: outcome.effect,
				});
				prior = outcome.game;
			}
			const { economyVersion, campaign, freePlay, marketingCents, ...original } = snapshot(prior);
			assert(campaign?.result === 'lost');
			const old = { ...original, format: 7 };
			await writeSnapshot(old);
			await sql`insert into retail_tycoon.ledger(owner_id,game_id,revision,command_id,day,outlet_id,kind,intent,result)
			select ${initialOwner.id},${fresh.id},revision,command_id,day,null,kind,intent,result
			from jsonb_to_recordset(${JSON.stringify(history)}::jsonb)
			as entries(revision bigint,command_id uuid,day integer,kind text,intent jsonb,result jsonb)`.execute(
				migration
			);
			next = await readGame(sessionCookie);
			assert.equal(next.economyVersion, 1);
			assert.deepEqual(next.campaign, campaign);
			assert.deepEqual(await storedState(), old);
			const baseline = await ledger();
			const move = {
				...intent(next),
				kind: 'continue-free-play',
				outletId: null,
			} satisfies Command;
			await accept(move);
			assert.equal(next.day, 366);
			assert.equal(next.freePlay, true);
			assert.deepEqual(next.campaign, campaign);
			const closing = {
				...intent(next),
				kind: 'advance',
				outletId: null,
				day: 366,
			} satisfies Command;
			await accept(closing);
			assert.equal(next.day, 367);
			assert.deepEqual(next.campaign, campaign);
			const view = await finance({ from: 366, to: 366 });
			assert.equal(view.audit.status, 'balanced');
			assert.equal(view.count, 1);
			assert.equal(view.operations[0]?.day, 366);
			assert.deepEqual((await ledger()).slice(0, baseline.length), baseline);
			await restart();
			assert.deepEqual(await readGame(sessionCookie), next);
			assert.deepEqual(await (await post(move)).json(), { game: next });
		}
	);

	await context.test(
		'delivers supplier orders before automation, rolls back atomically and preserves skipped history',
		async () => {
			assert.equal((await post({ kind: 'replace', saveVersion: version(next) })).status, 201);
			const fresh = await readGame(sessionCookie);
			await writeSnapshot(snapshot(createGame(fresh.id, legacyV2.seed, 2)));
			next = await readGame(sessionCookie);
			const before = next;
			await accept({ ...intent(next), kind: 'supply-contract', productId: 'bread', quantity: 75 });
			await accept({ ...intent(next), kind: 'supply-contract', productId: 'bun', quantity: 1 });
			await accept({ ...intent(next), kind: 'supply-contract', productId: 'milk', quantity: 500 });
			await accept({
				...intent(next),
				kind: 'rule',
				productId: 'bread',
				quantity: 100,
				threshold: 30,
				coverageDays: 3,
				mode: 'adaptive',
				maxUnitCents: null,
				maxBudgetCents: null,
				enabled: true,
			});
			assert.equal(next.businessCents, before.businessCents);
			assert.deepEqual(next.outlets, before.outlets);
			const path = (filter: { scope: string; result: string; page: number }) =>
				gamePath +
				'/supplies?' +
				new URLSearchParams({
					version: version(next),
					scope: filter.scope,
					result: filter.result,
					page: String(filter.page),
				}).toString();
			const query = { scope: '1', result: 'all', page: 1 };
			assert.equal((await request(path(query))).status, 401);
			assert.equal((await request(path(query), { cookie: otherCookie })).status, 412);
			const advance = () =>
				({ ...intent(next), kind: 'advance', day: next.day, outletId: null }) satisfies Command;
			while (next.day < 4) await accept(advance());
			const fourth = advance();
			await rollback(fourth);
			await accept(fourth);
			const report = next.reports.at(-1);
			assert(report);
			assert.equal(report.supplierSpendCents, 6800);
			assert(
				report.automation?.items.some(
					([outlet, product, , reason]) =>
						outlet === 1 && product === 'bread' && reason === 'threshold'
				)
			);
			const exact = await finance({ query: fourth.commandId + ':-80' });
			assert.equal(exact.count, 1);
			const purchase = exact.operations[0];
			assert(purchase);
			assert.equal(purchase.type, 'buy');
			assert.equal(purchase.source, 'contract');
			assert.equal(purchase.productId, 'bread');
			assert.equal(purchase.quantity, 75);
			assert.equal(purchase.unitCents, 90);
			assert.equal(purchase.outflow, 6750);
			assert.equal(purchase.inventoryCents, 6750);
			assert.equal(exact.filtered?.net, '0');
			assert.deepEqual(await (await post(fourth)).json(), { game: next });
			while (next.day < 6) await accept(advance());
			const sixth = advance();
			await accept(sixth);
			assert(
				!(await finance({ query: sixth.commandId, type: 'buy' })).operations.some(
					(row) => row.productId === 'milk'
				)
			);
			const fill = freeSpace(next.outlets[0]) - 25;
			assert(fill > 0);
			await accept({
				...intent(next),
				kind: 'buy',
				lines: [{ productId: 'rice', quantity: fill, unitCents: 150 }],
			});
			const seventh = advance();
			await accept(seventh);
			assert.equal((await finance({ query: seventh.commandId + ':-80' })).count, 0);
			assert.deepEqual(
				(await finance({ query: seventh.commandId + ':-79' })).operations.map((row) => [
					row.source,
					row.productId,
					row.quantity,
				]),
				[['contract', 'bun', 1]]
			);
			const dayBeforeCancel = next;
			const cancelled = {
				...intent(next),
				kind: 'cancel-supply',
				productId: 'milk',
			} satisfies Command;
			await accept(cancelled);
			assert.equal(next.businessCents, dayBeforeCancel.businessCents);
			assert.deepEqual(next.outlets, dayBeforeCancel.outlets);
			assert.deepEqual(next.reports, dayBeforeCancel.reports);
			assert.equal((await finance({ query: cancelled.commandId })).count, 0);
			const rows = await ledger();
			const replay = reconcile(
				next,
				rows.map((row) => ({ ...row, commandId: row.command_id, outletId: row.outlet_id }))
			);
			assert.equal(replay.audit.status, 'balanced');
			const sqlView = await finance({ query: 'bread', scope: 1 });
			assert.deepEqual(
				sqlView,
				localFinance(next, replay.commands, replay.audit, {
					...defaultFilter,
					query: 'bread',
					scope: 1,
				})
			);
			const response = await request(path({ ...query, result: 'skipped' }), {
				cookie: sessionCookie,
			});
			assert.equal(response.status, 200);
			const skipped = localSupplies(next, replay.commands, replay.audit, {
				scope: 1,
				result: 'skipped',
				page: 1,
			});
			assert.deepEqual(await response.json(), skipped);
			assert.equal(skipped.count, 2);
			assert.deepEqual(
				skipped.entries.map((row) => [row.day, row.productId, row.reason, row.operationId]),
				[
					[7, 'bread', 'capacity', null],
					[6, 'milk', 'capacity', null],
				]
			);
			const purchased = localSupplies(next, replay.commands, replay.audit, {
				scope: 1,
				result: 'purchased',
				page: 1,
			});
			assert.equal(purchased.count, 3);
			assert.equal(purchased.entries[0]?.operationId, seventh.commandId + ':-79');
			assert.deepEqual(
				await (
					await request(path({ ...query, result: 'purchased' }), { cookie: sessionCookie })
				).json(),
				purchased
			);
			await restart();
			assert.deepEqual(await readGame(sessionCookie), next);
			assert.deepEqual(await ledger(), rows);
			assert.deepEqual(
				(await finance({ query: fourth.commandId + ':-80' })).operations,
				exact.operations
			);
		}
	);

	await context.test(
		'charges one advertisement, replays event loss with paid rent and projects the exact receipt',
		async () => {
			assert.equal((await post({ kind: 'replace', saveVersion: version(next) })).status, 201);
			const opened = await readGame(sessionCookie);
			assert.equal(opened.economyVersion, currentEconomyVersion);
			const seed = '00000000-0000-4000-8000-000000000004';
			await writeSnapshot(snapshot(createGame(opened.id, seed, 3)));
			next = await readGame(sessionCookie);
			const close = () =>
				({ ...intent(next), kind: 'advance', outletId: null, day: next.day }) as const;
			while (next.day < 8) await accept(close());
			const opening = next;
			const leaflet = {
				...intent(next),
				kind: 'advertise',
				offerId: 'leaflets',
				replaceCampaignId: null,
			} as const;
			const challenger = { ...leaflet, commandId: randomUUID() };
			const registrations = await Promise.all([post(leaflet), post(challenger)]);
			assert.deepEqual(registrations.map((row) => row.status).sort(), [201, 412]);
			next = await readGame(sessionCookie);
			const ad = next.campaigns?.[0];
			assert(ad);
			const winner = ad.campaignId === leaflet.commandId ? leaflet : challenger;
			assert.equal(next.businessCents, opening.businessCents - 10000);
			assert.equal(next.marketingCents, 10000);
			assert.deepEqual(next.reports, opening.reports);
			const exact = await finance({ type: 'marketing', query: winner.commandId + ':1' });
			assert.equal(exact.count, 1);
			assert.deepEqual(
				exact.operations.map((row) => [
					row.source,
					row.outflow,
					row.operating,
					row.offerId,
					row.campaignId,
				]),
				[['marketing', 10000, 10000, 'leaflets', ad.campaignId]]
			);
			assert.deepEqual(await (await post(winner)).json(), { game: next });
			const unchanged = next;
			const stale = {
				...intent(next),
				kind: 'advertise',
				offerId: 'online',
				replaceCampaignId: randomUUID(),
			} as const;
			assert.equal((await post(stale)).status, 422);
			assert.deepEqual(await readGame(sessionCookie), unchanged);
			const replacement = {
				...intent(next),
				kind: 'advertise',
				offerId: 'online',
				replaceCampaignId: ad.campaignId,
			} as const;
			await rollback(replacement);
			await accept(replacement);
			assert.equal(next.marketingCents, 40000);
			assert.deepEqual(
				next.campaigns?.map(({ offerId, startDay, endDay }) => [offerId, startDay, endDay]),
				[['online', 8, 37]]
			);
			await accept(close());
			assert.deepEqual(
				next.reports[7]?.environment?.map(({ offerId, trafficBps }) => [offerId, trafficBps]),
				[['online', 12500]]
			);
			while (next.day < 30) await accept(close());
			await accept({
				...intent(next),
				kind: 'buy',
				lines: [{ productId: 'bread', quantity: 100, unitCents: 100 }],
			});
			const theft = close();
			await rollback(theft);
			await accept(theft);
			const report = next.reports.at(-1);
			assert(report);
			assert.equal(report.day, 30);
			assert.deepEqual(report.environment, [
				{
					outletId: 1,
					offerId: 'online',
					trafficBps: 12500,
					event: 'theft',
					cashLossCents: 2000,
					stockLossCents: 300,
				},
			]);
			assert.equal(report.operatingCents, 32300);
			assert.equal(report.rent?.status, 'paid');
			const financeDay = await finance({ from: 30, to: 30, scope: 1 });
			assert.equal(financeDay.period?.rent, '30000');
			const loss = await finance({ type: 'event-loss', query: theft.commandId + ':-120' });
			assert.equal(loss.count, 1);
			assert.deepEqual(
				loss.operations.map((row) => [
					row.source,
					row.eventKind,
					row.outflow,
					row.operating,
					row.inventoryQuantity,
					row.inventoryCents,
				]),
				[['event', 'theft', 2000, 2300, -3, -300]]
			);
			assert.deepEqual(await (await post(theft)).json(), { game: next });
			const eventsPath = (scope: string, page: number) =>
				gamePath +
				'/events?' +
				new URLSearchParams({ version: version(next), scope, page: String(page) }).toString();
			assert.equal((await request(eventsPath('1', 1))).status, 401);
			assert.equal((await request(eventsPath('1', 1), { cookie: otherCookie })).status, 412);
			assert.equal(
				(await request(eventsPath('1', 1) + '&result=all', { cookie: sessionCookie })).status,
				400
			);
			while (next.day <= 38) await accept(close());
			assert.equal(next.reports[36]?.environment?.[0]?.offerId, 'online');
			assert.equal(next.reports[37]?.environment?.[0]?.offerId ?? null, null);
			assert.equal(next.campaigns, undefined);
			const rows = await ledger();
			const replay = reconcile(
				next,
				rows.map((row) => ({ ...row, commandId: row.command_id, outletId: row.outlet_id }))
			);
			assert.equal(replay.audit.status, 'balanced');
			assert.deepEqual(
				await finance({ from: 30, to: 30, scope: 1 }),
				localFinance(next, replay.commands, replay.audit, {
					...defaultFilter,
					from: 30,
					to: 30,
					scope: 1,
				})
			);
			const events = localEvents(next, replay.commands, replay.audit, { scope: 1, page: 1 });
			assert(
				events.entries.some(
					(row) => row.day === 30 && row.operationId === theft.commandId + ':-120'
				)
			);
			assert.deepEqual(
				await (await request(eventsPath('1', 1), { cookie: sessionCookie })).json(),
				events
			);
			await restart();
			assert.deepEqual(await readGame(sessionCookie), next);
			assert.deepEqual(await ledger(), rows);
			assert.deepEqual(
				await (await request(eventsPath('1', 1), { cookie: sessionCookie })).json(),
				events
			);
		}
	);

	const wrongPassword = await request('login', { body: { email, password: 'wrong' } });
	const missingUser = await request('login', {
		body: { email: randomUUID() + '@example.test', password: 'wrong' },
	});
	assert.equal(wrongPassword.status, 401);
	assert.equal(missingUser.status, 401);
	const { code: wrongCode, message: wrongMessage } = JSON.parse(
		await wrongPassword.text()
	) as Record<string, unknown>;
	const { code: missingCode, message: missingMessage } = JSON.parse(
		await missingUser.text()
	) as Record<string, unknown>;
	assert.deepEqual([wrongCode, wrongMessage], [missingCode, missingMessage]);

	const login = await request('login', { body: { email, password } });
	assert.equal(login.status, 201);
	assert.deepEqual(await login.json(), expected);
	const loginCookie = login.headers.getSetCookie()[0]?.split(';')[0];
	assert(loginCookie && loginCookie !== sessionCookie);
	const logout = await request('logout', { body: {}, cookie: sessionCookie });
	assert.equal(logout.status, 201);
	assert.match(logout.headers.get('set-cookie') ?? '', /Max-Age=0/iu);
	assert.equal((await request('account', { cookie: sessionCookie })).status, 401);
	assert.equal((await request('account', { cookie: loginCookie })).status, 200);
	await sql`update auth.session set "expiresAt" = now() - interval '1 second' where "userId" = ${initialOwner.id}`.execute(
		migration
	);
	assert.deepEqual(await (await request('session', { cookie: loginCookie })).json(), {
		user: null,
	});
	assert.equal((await request('account', { cookie: loginCookie })).status, 401);

	const limited = randomUUID() + '@example.test';
	const attempts = await Promise.all(
		Array.from({ length: 10 }, () =>
			request('login', { body: { email: limited, password: 'wrong' } })
		)
	);
	assert.equal(attempts.filter(({ status }) => status === 401).length, 8);
	assert.equal(attempts.filter(({ status }) => status === 429).length, 2);

	const access = await sql<{
		ddl: boolean;
		fast_path: boolean;
		session_delete: boolean;
		passwords_update: boolean;
	}>`
		select has_schema_privilege('auth', 'CREATE') as ddl,
			has_table_privilege('auth.session', 'UPDATE') as fast_path,
			has_table_privilege('auth.session', 'DELETE') as session_delete,
			has_table_privilege('auth.account', 'UPDATE') as passwords_update
	`.execute(runtime);
	assert.deepEqual(access.rows[0], {
		ddl: false,
		fast_path: false,
		session_delete: true,
		passwords_update: false,
	});
});
