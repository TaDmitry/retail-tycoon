import {
	availableBusiness,
	type Command,
	createGame,
	decodeGuest,
	defaultFilter,
	encodeGuest,
	type Entry,
	entryCore,
	execute,
	type Game,
	inspectGuest,
	type Intent,
	localFinance,
	pack,
	quote,
	reservedRent,
	snapshot,
	sumOperations,
	withdrawalLimit,
} from '@retail-tycoon/game-core';
import { expect, it } from 'vitest';

const start = () => createGame(crypto.randomUUID(), '00000000-0000-4000-8000-000000000001', 2);
const bread = { productId: 'bread', quantity: 100, unitCents: 100 };
function command(game: Game, intent: Intent): Command {
	return {
		...intent,
		commandId: crypto.randomUUID(),
		gameId: game.id,
		revision: game.revision,
		outletId: intent.kind === 'withdraw' ? null : game.outlets[0].id,
	};
}
function run(opening = start()) {
	let game = opening;
	const entries: Entry[] = [];
	return {
		get game() {
			return game;
		},
		entries,
		post(intent: Intent) {
			const cmd = command(game, intent);
			const result = execute(game, cmd);
			if ('error' in result) throw new Error(result.error);
			entries.push(pack(cmd, result.effect));
			game = result.game;
		},
		encode() {
			return JSON.parse(encodeGuest(game, entries)) as unknown;
		},
		advanceTo(day: number) {
			while (game.day < day) this.post({ kind: 'advance', day: game.day });
		},
	};
}

it('reserves cash without posting a transaction and pays rent only on schedule', () => {
	const game = run();
	expect(withdrawalLimit(game.game)).toBe(0);
	expect(execute(game.game, command(game.game, { kind: 'withdraw', amountCents: 1 }))).toEqual({
		error: 'withdrawLimit',
	});
	game.post({ kind: 'buy', lines: [bread] });
	expect(game.game.businessCents).toBe(990000);
	expect(availableBusiness(game.game)).toBe(960000);
	expect(reservedRent(game.game)).toBe(30000);
	expect(quote({ ...game.game, businessCents: 39999 }, [bread])).toBe('reserve');
	expect(quote({ ...game.game, businessCents: 9999 }, [bread])).toBe('funds');
	game.advanceTo(30);
	expect(game.game.reports.every((day) => !day.rent)).toBe(true);
	const before = game.game;
	game.post({ kind: 'advance', day: 30 });
	expect(game.game.reports.at(-1)).toMatchObject({
		day: 30,
		revenueCents: 0,
		cashCents: -30000,
		operatingCents: 30000,
		netCents: -30000,
		rent: { amountCents: 30000, status: 'paid' },
	});
	expect(game.game.businessCents).toBe(before.businessCents - 30000);
	expect(game.game.personalCents).toBe(before.personalCents);
	expect(game.game.outlets[0].stock).toEqual(before.outlets[0].stock);
	expect(game.game.outlets[0].rent.nextDay).toBe(60);
	game.advanceTo(61);
	expect(game.game.reports.flatMap((day) => (day.rent ? [day.day] : []))).toEqual([30, 60]);
	expect(decodeGuest(game.encode())?.audit.status).toBe('balanced');
});

it('keeps a withdrawal out of profit, stock and outlet filters', () => {
	const runState = run();
	runState.post({ kind: 'buy', lines: [bread] });
	runState.post({ kind: 'advance', day: 1 });
	const before = runState.game;
	const limit = withdrawalLimit(before);
	expect(limit).toBeGreaterThan(1);
	expect(execute(before, command(before, { kind: 'withdraw', amountCents: limit + 1 }))).toEqual({
		error: 'withdrawLimit',
	});
	runState.post({ kind: 'withdraw', amountCents: limit });
	expect(runState.game.businessCents).toBe(before.businessCents - limit);
	expect(runState.game.personalCents).toBe(limit);
	expect(runState.game.outlets[0].stock).toEqual(before.outlets[0].stock);
	const save = decodeGuest(runState.encode());
	if (!save) throw Error('Invalid save');
	const view = localFinance(save.game, save.commands, save.audit, { ...defaultFilter, scope: 1 });
	expect(view.total?.net).toBe(String(before.reports[0]?.grossCents));
	expect(view.total?.withdrawn).toBe(String(limit));
	expect(view.period?.withdrawn).toBe('0');
	expect(view.operations.some((row) => row.type === 'withdraw')).toBe(false);
	const synthetic = {
		...before,
		businessCents: 1200000,
		personalCents: 50000,
		reports: before.reports.map((report) => ({ ...report, grossCents: 250000 })),
	};
	expect(withdrawalLimit(synthetic)).toBe(200000);
	const withdrawal = execute(
		synthetic,
		command(synthetic, { kind: 'withdraw', amountCents: 100000 })
	);
	expect(withdrawal).toMatchObject({ game: { businessCents: 1100000, personalCents: 150000 } });
});

it('preserves sales on the bankruptcy day and leaves the failed payment outside money flows', () => {
	const {
		reports,
		opening,
		rentFromRevision,
		outlets: [{ rent, openedDay, ...outlet }],
		expansionCents,
		rules,
		adaptFromRevision,
		forecasts,
		forecastBasis,
		economyVersion,
		marketingCents,
		freePlay,
		campaign,
		...base
	} = start();
	outlet.stock[0] = { productId: 'bread', quantity: 20, totalCostCents: 2000, retailCents: 400 };
	const old = {
		...base,
		outlet,
		format: 2,
		operations: [],
		businessCents: 20000,
		personalCents: 500,
	};
	const converted = decodeGuest(old);
	if (!converted) throw Error('Invalid opening');
	const state = run(converted.game);
	state.advanceTo(30);
	const before = state.game.businessCents;
	state.post({ kind: 'advance', day: 30 });
	expect(state.game).toMatchObject({
		status: 'bankrupt',
		day: 30,
		businessCents: 20000,
		personalCents: 500,
	});
	expect(state.game.reports.at(-1)).toMatchObject({
		rent: { amountCents: 30000, balanceCents: before, status: 'unpaid' },
		operatingCents: 0,
		cashCents: 0,
	});
	expect(execute(state.game, command(state.game, { kind: 'buy', lines: [bread] }))).toEqual({
		error: 'bankrupt',
	});
	const saved = decodeGuest(state.encode());
	if (!saved) throw Error('Invalid terminal game');
	expect(saved.audit.status).toBe('limited');
	const view = localFinance(saved.game, saved.commands, saved.audit, defaultFilter);
	expect(view.total?.rent).toBe('0');
	expect(view.total?.outflow).toBe('0');

	const saleCycle = run(converted.game);
	saleCycle.advanceTo(30);
	saleCycle.post({ kind: 'price', productId: 'bread', retailCents: 125 });
	const day30 = saleCycle.game;
	const sales = execute(day30, command(day30, { kind: 'advance', day: 30 }), {
		visitors: 80,
		buyers: 20,
		demand: outlet.stock.map((_, index) => (index ? 0 : 20)),
	});
	expect(sales).toMatchObject({
		game: { status: 'bankrupt', businessCents: 22500 },
		effect: { report: { revenueCents: 2500, costCents: 2000, netCents: 500, cashCents: 2500 } },
	});
});

it('migrates V3 without retroactive rent or reserve and detects gaps, tampering and duplicate UUIDs', () => {
	const legacy = run({ ...start(), rentFromRevision: Infinity });
	legacy.advanceTo(32);
	const {
		rentFromRevision,
		outlets: [{ rent, openedDay, ...outlet }],
		expansionCents,
		rules,
		adaptFromRevision,
		forecasts,
		forecastBasis,
		economyVersion,
		marketingCents,
		freePlay,
		campaign,
		...old
	} = snapshot(legacy.game);
	const v3 = { ...old, outlet, format: 3, operations: legacy.entries.map(entryCore) };
	const migrated = decodeGuest(v3);
	if (!migrated) throw Error('Invalid V3 conversion');
	expect(migrated.game.outlets[0].rent.nextDay).toBe(60);
	expect(migrated.game.reports).toEqual(legacy.game.reports);
	const current = run(migrated.game);
	current.entries.push(...migrated.entries);
	current.advanceTo(61);
	expect(
		decodeGuest(current.encode())
			?.game.reports.filter((row) => row.rent)
			.map((row) => row.day)
	).toEqual([60]);
	const state = snapshot(current.game);
	const mismatch = inspectGuest({
		...state,
		businessCents: state.businessCents + 1,
		operations: current.entries,
	});
	expect(mismatch?.audit.differences).toContainEqual({
		field: 'businessCents',
		expected: String(state.businessCents),
		actual: String(state.businessCents + 1),
		delta: '1',
	});
	const duplicate = inspectGuest({
		...state,
		operations: [current.entries[0], ...current.entries],
	});
	expect(duplicate?.audit.differences[0]?.field).toBe('duplicate.2');
	expect(inspectGuest({ ...state, operations: current.entries.slice(0, -1) })?.audit.status).toBe(
		'mismatch'
	);
	expect(decodeGuest({ ...state, operations: [] })).toBeNull();
});

it('aggregates money and receipts with exact BigInt sums beyond the safe integer range', () => {
	const aggregate = sumOperations(
		Array.from({ length: 250 }, (_, i) => ({
			id: String(i),
			commandId: String(i),
			day: 1,
			ordinal: 1,
			order: 1,
			revision: i + 2,
			outletId: 1,
			type: 'sale',
			inflow: Number.MAX_SAFE_INTEGER,
			revenue: Number.MAX_SAFE_INTEGER,
			costOfGoods: Number.MAX_SAFE_INTEGER - 2,
			purchases: 2,
		}))
	);
	expect(aggregate).toMatchObject({
		revenue: String(BigInt(Number.MAX_SAFE_INTEGER) * 250n),
		gross: '500',
		net: '500',
		purchases: '500',
		average: '4503599627370496',
	});
});

it('preserves an old purchase that crossed the future reserve and leaves completed V3 runs closed', () => {
	const {
		rentFromRevision,
		outlets: [{ rent, openedDay, ...outlet }],
		expansionCents,
		rules,
		adaptFromRevision,
		forecastBasis,
		forecasts,
		economyVersion,
		marketingCents,
		campaign,
		freePlay,
		opening,
		reports,
		...base
	} = start();
	const v2 = {
		...base,
		outlet,
		format: 2,
		operations: [],
		businessCents: 35000,
		personalCents: 2000,
	};
	const converted = decodeGuest(v2);
	if (!converted) throw Error('Invalid V2 save');
	const old = run({ ...converted.game, rentFromRevision: Infinity });
	old.post({ kind: 'buy', lines: [bread] });
	const {
		outlets: priorOutlets,
		expansionCents: priorExpansion,
		rules: priorRules,
		adaptFromRevision: priorAdaptFromRevision,
		forecastBasis: priorForecastBasis,
		forecasts: priorForecasts,
		economyVersion: priorEconomyVersion,
		marketingCents: priorMarketingCents,
		campaign: priorCampaign,
		freePlay: priorFreePlay,
		...prior
	} = snapshot(old.game);
	const v3 = { ...prior, format: 3, outlet, operations: old.entries.map(entryCore) };
	v3.outlet = { ...outlet, stock: priorOutlets[0].stock };
	const saved = decodeGuest(v3);
	expect(saved?.game.businessCents).toBe(25000);
	expect(saved?.game.personalCents).toBe(2000);
	expect(saved && withdrawalLimit(saved.game)).toBe(0);
	expect(saved && quote(saved.game, [bread])).toBe('reserve');

	const year = run({ ...start(), rentFromRevision: Infinity });
	year.advanceTo(365);
	year.post({ kind: 'advance', day: 365 });
	const {
		outlets: completeOutlets,
		expansionCents: completeExpansion,
		rules: completeRules,
		adaptFromRevision: completeAdaptFromRevision,
		forecastBasis: completeForecastBasis,
		forecasts: completeForecasts,
		economyVersion: completeEconomyVersion,
		marketingCents: completeMarketingCents,
		campaign: completeCampaign,
		freePlay: completeFreePlay,
		...complete
	} = snapshot(year.game);
	const {
		rent: completeRent,
		openedDay: completeOpenedDay,
		...completeOutlet
	} = completeOutlets[0];
	const restored = decodeGuest({
		...complete,
		format: 3,
		outlet: completeOutlet,
		operations: year.entries.map(entryCore),
	});
	expect(restored?.game.status).toBe('complete');
	expect(restored?.game.outlets[0].rent.nextDay).toBe(390);
	expect(restored && reservedRent(restored.game)).toBe(0);
});
