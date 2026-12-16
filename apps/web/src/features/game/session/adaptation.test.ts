import {
	type Command,
	createGame,
	decodeGame,
	decodeGuest,
	developmentQuote,
	encodeGuest,
	type Entry,
	entryCore,
	execute,
	forecastOrder,
	type Game,
	type Intent,
	localAdaptation,
	nextForecast,
	type Observation,
	observe,
	operationRows,
	outletRules,
	pack,
	reconcile,
	type RuleIntent,
	snapshot,
	type VerifiedCommand,
} from '@retail-tycoon/game-core';
import { expect, it } from 'vitest';

import { playGuest } from './index';

const seed = '00000000-0000-4000-8000-000000000001';
const fresh = () => createGame(crypto.randomUUID(), seed, 2);
const bread: RuleIntent = {
	kind: 'rule',
	productId: 'bread',
	enabled: true,
	threshold: 30,
	quantity: 100,
	maxUnitCents: null,
	maxBudgetCents: null,
};

function command(game: Game, action: Intent, outletId: number | null): Command {
	return {
		...action,
		gameId: game.id,
		commandId: crypto.randomUUID(),
		revision: game.revision,
		outletId,
	};
}
function current(game: Game, outletId = 1, productId = 'bread') {
	const product = game.forecasts
		.find((outlet) => outlet.outletId === outletId)
		?.products.find((row) => row.productId === productId);
	if (!product) throw Error('Missing forecast');
	return product;
}
function fakeDemand(game: Game, demand: number, buyers: number): Observation {
	return {
		visitors: outletRules.kiosk.traffic,
		buyers,
		demand: game.outlets[0].stock.map((row) => (row.productId === 'bread' ? demand : 0)),
	};
}
function run(initial = fresh()) {
	let game = initial;
	const entries: Entry[] = [];
	const history: VerifiedCommand[] = [];
	function post(action: Intent, outletId: number | null = 1, observation?: Observation) {
		const intent = command(game, action, outletId);
		const result = execute(game, intent, observation ?? false);
		if ('error' in result) throw Error(result.error);
		const row = {
			commandId: intent.commandId,
			outletId,
			day: game.day,
			kind: intent.kind,
			intent,
			result: result.effect,
			revision: result.game.revision,
		};
		history.push(row);
		entries.push(pack(intent, result.effect));
		game = result.game;
		return row;
	}
	return {
		get game() {
			return game;
		},
		entries,
		history,
		post,
		day: (observation?: Observation) => post({ kind: 'advance', day: game.day }, null, observation),
	};
}

it('matches PRODUCT examples, respects missing/closed inputs, and uses half-up fixed point', () => {
	const steps = [30, 35, 40].reduce<number[]>(
		(values, demand) => [
			...values,
			nextForecast(values.at(-1) ?? 200000, { kind: 'observed', demand }),
		],
		[]
	);
	expect(steps).toEqual([220000, 246000, 276800]);
	expect(forecastOrder(200000, 3, 10)).toEqual({ targetStock: 60, quantity: 50 });
	expect(forecastOrder(276800, 3, 10)).toEqual({ targetStock: 84, quantity: 74 });
	expect(nextForecast(100000, { kind: 'observed', demand: 20 })).toBe(120000);
	expect(nextForecast(200000, { kind: 'observed', demand: 0 })).toBe(160000);
	expect(nextForecast(200000, { kind: 'closed' })).toBe(200000);
	expect(nextForecast(200000, { kind: 'missing' })).toBe(200000);
	expect(nextForecast(1, { kind: 'observed', demand: 0 })).toBe(1);
	expect(nextForecast(2, { kind: 'observed', demand: 0 })).toBe(2);
	expect(nextForecast(3, { kind: 'observed', demand: 0 })).toBe(2);
	expect(forecastOrder(10001, 7, 0)).toEqual({ targetStock: 8, quantity: 8 });
	for (const demand of [-1, NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER]) {
		expect(() => nextForecast(200000, { kind: 'observed', demand })).toThrow(RangeError);
	}
	for (const days of [0, 1.5, 8]) expect(() => forecastOrder(200000, days, 0)).toThrow(RangeError);
});

it('learns potential demand rather than sales, including zero inventory and actual zero demand', () => {
	const state = run();
	state.post({ ...bread, enabled: false });
	state.post({ kind: 'buy', lines: [{ productId: 'bread', quantity: 5, unitCents: 100 }] });
	const before = state.game;
	expect(before.forecasts[0]?.products).toHaveLength(14);
	expect(current(before)).toMatchObject({
		initialScaled: 120000,
		forecastScaled: 120000,
		count: 0,
		last: null,
	});
	const different = {
		...before,
		forecasts: before.forecasts.map((row) => ({
			...row,
			products: row.products.map((p) => ({ ...p, forecastScaled: p.forecastScaled * 2 })),
		})),
	};
	expect(observe(before)).toEqual(observe(different));
	state.day(fakeDemand(state.game, 20, 5));
	expect(current(state.game)).toMatchObject({
		count: 1,
		forecastScaled: 136000,
		last: { previousScaled: 120000, demand: 20, sold: 5, day: 1 },
	});
	expect(current(state.game, 1, 'bun').forecastScaled).toBe(80000);
	state.day(fakeDemand(state.game, 20, 0));
	expect(current(state.game)).toMatchObject({
		count: 2,
		forecastScaled: 148800,
		last: { demand: 20, sold: 0, day: 2 },
	});
	state.day(fakeDemand(state.game, 0, 0));
	expect(current(state.game)).toMatchObject({
		count: 3,
		forecastScaled: 119040,
		last: { demand: 0, sold: 0, day: 3 },
	});
	expect(reconcile(state.game, state.history).audit.status).toBe('balanced');
});

it('uses yesterday’s forecast for real purchases and preserves past explanations after mode changes and reset', () => {
	const state = run();
	state.post({ ...bread, mode: 'adaptive', coverageDays: 3 });
	const first = state.day(fakeDemand(state.game, 20, 20));
	const firstExpected = {
		quantity: 36,
		reason: 'purchased',
		adaptive: { forecastScaled: 120000, coverageDays: 3, targetStock: 36, epoch: 1 },
	};
	expect(first.result).toMatchObject({ automation: [firstExpected] });
	expect(current(state.game).forecastScaled).toBe(136000);
	const second = state.day(fakeDemand(state.game, 20, 20));
	expect(second.result).toMatchObject({
		automation: [
			{ quantity: 25, stockBefore: 16, adaptive: { forecastScaled: 136000, targetStock: 41 } },
		],
	});
	expect(operationRows(second).find((row) => row.type === 'buy')).toMatchObject({
		outflow: 2500,
		inventoryCents: 2500,
		source: 'automation',
	});
	state.post({ ...bread, mode: 'fixed', coverageDays: 7 });
	const before = structuredClone(state.game);
	const reset = state.post({ kind: 'reset-adaptation' });
	expect(operationRows(reset)).toEqual([]);
	expect(state.game).toMatchObject({
		businessCents: before.businessCents,
		outlets: before.outlets,
		rules: before.rules,
		day: before.day,
	});
	expect(current(state.game)).toMatchObject({
		initialScaled: 120000,
		forecastScaled: 120000,
		count: 0,
		last: null,
	});
	state.day(fakeDemand(state.game, 30, 30));
	expect(current(state.game)).toMatchObject({ forecastScaled: 156000, count: 1 });
	const { commands, audit } = reconcile(state.game, state.history);
	expect(audit.status).toBe('balanced');
	const view = localAdaptation(state.game, commands, audit, {
		outletId: 1,
		productId: 'bread',
		page: 1,
	});
	expect(view.entries.map((row) => row.type)).toEqual([
		'observation',
		'reset',
		'observation',
		'observation',
		'start',
	]);
	expect(view.entries[2]).toMatchObject({
		epoch: 1,
		decision: {
			quantity: 25,
			adaptive: { targetStock: 41 },
			operationId: second.commandId + ':-40',
		},
	});
	expect(view.entries[3]).toMatchObject({ decision: firstExpected });
	expect(decodeGuest(JSON.parse(encodeGuest(state.game, state.entries)))?.game).toEqual(state.game);
});

it('skips zero and oversized adaptive orders without weakening BUY-001 or mutating the cash', () => {
	const state = run();
	for (let day = 1; day <= 20; day++)
		state.day({
			visitors: 92,
			buyers: 0,
			demand: state.game.outlets[0].stock.map((item) => (item.productId === 'bread' ? 92 : 0)),
		});
	state.post({ ...bread, mode: 'adaptive', coverageDays: 7, maxBudgetCents: 99 });
	const capped = state.day(fakeDemand(state.game, 0, 0));
	expect(capped.result).toMatchObject({ automation: [{ reason: 'budget' }] });
	state.post({ ...bread, mode: 'adaptive', coverageDays: 7 });
	const before = state.game;
	const skip = state.day(fakeDemand(state.game, 0, 0));
	const amount = forecastOrder(current(before).forecastScaled, 7, 0).quantity;
	expect(amount).toBeGreaterThan(500);
	expect(skip.result).toMatchObject({ automation: [{ reason: 'capacity', quantity: amount }] });
	expect(state.game.businessCents).toBe(before.businessCents);
	const zero = run();
	zero.post({ kind: 'buy', lines: [{ productId: 'bread', quantity: 13, unitCents: 100 }] });
	zero.post({ ...bread, mode: 'adaptive', coverageDays: 1 });
	expect(zero.day(fakeDemand(zero.game, 0, 0)).result).toMatchObject({
		automation: [{ quantity: 0, reason: 'target', totalCents: 0 }],
	});
	expect(decodeGame(zero.game)).toEqual(zero.game);
});

it('uses independently resettable epochs across both stores and all products', () => {
	const state = run();
	for (const item of outletRules.kiosk.products) {
		state.post({
			kind: 'price',
			productId: item.id,
			retailCents: Math.round(item.marketCents + item.costCents / 2),
		});
		state.post({
			...bread,
			productId: item.id,
			threshold: item.baseDemand * 2,
			quantity: item.baseDemand * 2,
		});
	}
	while (developmentQuote(state.game, 'upgrade', 1).error) {
		if (state.game.day >= 30) throw Error('Expected to earn upgrade');
		state.day();
	}
	const oldRule = state.game.rules[0];
	const upgrade = state.post({ kind: 'upgrade' });
	expect(state.game.rules[0]).toEqual(oldRule);
	expect(state.game.forecasts[0]).toMatchObject({ epoch: upgrade.revision, outletType: 'store' });
	expect(current(state.game)).toMatchObject({ initialScaled: 270000, count: 0 });
	expect(state.game.forecasts[0]?.products).toHaveLength(20);
	state.day();
	state.post({ kind: 'open' }, 2);
	expect(current(state.game, 1).count).toBe(1);
	expect(current(state.game, 2)).toMatchObject({ forecastScaled: 270000, count: 0 });
	state.post({ kind: 'price', productId: 'bread', retailCents: 250 }, 2);
	state.day();
	const second = current(state.game, 2);
	expect(second).toMatchObject({ last: { demand: 0 }, forecastScaled: 216000, count: 1 });
	expect(current(state.game, 1).last?.demand).toBeGreaterThan(0);
	state.post({ kind: 'reset-adaptation' });
	expect(current(state.game, 1)).toMatchObject({ forecastScaled: 270000, count: 0 });
	expect(current(state.game, 2)).toEqual(second);
	const { commands, audit } = reconcile(state.game, state.history);
	expect(audit.status).toBe('balanced');
	const page = localAdaptation(state.game, commands, audit, {
		outletId: 1,
		productId: 'bread',
		page: 1,
	});
	expect(page.entries.map((row) => row.type)).toContain('upgrade');
	expect(page.entries.at(-1)?.type).toBe('start');
});

it('continues V6 without historical backfill and verifies the first non-day command marker', () => {
	const old = run();
	old.post(bread);
	old.day();
	const {
		adaptFromRevision,
		forecastBasis,
		forecasts,
		economyVersion,
		marketingCents,
		campaign,
		freePlay,
		...snapshotV6
	} = snapshot(old.game);
	const historyV6 = old.history.map((row) => {
		const { adaptationStart, economyStart, ...result } = row.result;
		if (result.kind === 'advance') {
			const { adaptation, ...oldDay } = result;
			return { ...row, result: oldDay };
		}
		return { ...row, result };
	});
	const raw = { ...snapshotV6, format: 6, operations: old.entries.map(entryCore) };
	const guest = decodeGuest(raw);
	const account = decodeGame({ ...snapshotV6, format: 6, reports: old.game.reports });
	if (!guest || !account) throw Error('Missing V6');
	expect(guest.game).toEqual(account);
	expect(account.adaptFromRevision).toBe(account.revision);
	expect(current(account)).toMatchObject({
		count: 0,
		initialScaled: 120000,
		forecastScaled: 120000,
	});
	expect(account.reports).toEqual(old.game.reports);
	expect(account.rules).toEqual(old.game.rules);
	expect(reconcile(account, historyV6).audit.status).toBe('balanced');
	const state = run(account);
	state.history.push(...historyV6);
	state.entries.push(...guest.entries);
	const fixed = state.post({
		kind: 'buy',
		lines: [{ productId: 'bun', quantity: 1, unitCents: 50 }],
	});
	expect(fixed.result.adaptationStart).toMatchObject({
		basis: { kioskTraffic: 80, storeTraffic: 180 },
		epochs: [{ epoch: account.revision, startedDay: account.day, outletId: 1 }],
	});
	expect(current(state.game).count).toBe(0);
	const corrupted = structuredClone(state.history);
	const start = corrupted.at(-1)?.result.adaptationStart;
	if (!start) throw Error('Missing recorded start');
	start.basis.storeTraffic++;
	expect(reconcile(state.game, corrupted).audit.status).toBe('mismatch');
	const saved = decodeGuest(JSON.parse(encodeGuest(state.game, state.entries)));
	expect(saved?.game).toEqual(state.game);
	state.day();
	expect(current(state.game).count).toBe(1);
	const restored = decodeGuest(JSON.parse(encodeGuest(state.game, state.entries)));
	expect(restored?.game).toEqual(state.game);
	expect(restored?.commands.slice(0, historyV6.length)).toEqual(historyV6);
});

it('replays snapshots, epochs, adaptive decisions and samples rather than trusting journal outputs', () => {
	const state = run();
	state.post({ ...bread, mode: 'adaptive', coverageDays: 3 });
	for (let i = 0; i < 35; i++) state.day();
	const reset = state.post({ kind: 'reset-adaptation' });
	state.day();
	const { game, history } = state;
	const { commands, audit } = reconcile(game, history);
	expect(audit.status).toBe('balanced');
	const first = localAdaptation(game, commands, audit, {
		outletId: 1,
		productId: 'bread',
		page: 1,
	});
	const second = localAdaptation(game, commands, audit, {
		outletId: 1,
		productId: 'bread',
		page: 2,
	});
	expect(first.entries).toHaveLength(25);
	expect(second.entries).toHaveLength(13);
	expect(second.entries.at(-1)?.type).toBe('start');
	expect(first.entries[1]).toMatchObject({ type: 'reset', epoch: reset.revision });
	const changed = structuredClone(game);
	current(changed).forecastScaled++;
	expect(reconcile(changed, history).audit.status).toBe('mismatch');
	const variants = [
		(rows: VerifiedCommand[]) => {
			const row = rows[1]?.result;
			if (row?.kind !== 'advance' || !row.adaptation?.[0]?.updates[0]) throw Error('Missing day');
			row.adaptation[0].updates[0][0]++;
		},
		(rows: VerifiedCommand[]) => {
			const row = rows[1]?.result;
			if (row?.kind !== 'advance' || !row.adaptation?.[0]) throw Error('Missing day');
			row.adaptation[0].epoch++;
		},
		(rows: VerifiedCommand[]) => {
			const row = rows[1]?.result;
			if (row?.kind !== 'advance' || !row.automation?.[0]) throw Error('Missing day');
			row.automation[0].quantity++;
		},
		(rows: VerifiedCommand[]) => {
			const row = rows[1]?.result;
			if (row?.kind !== 'advance' || !row.lines[0]) throw Error('Missing demand');
			row.lines[0][1]++;
		},
		(rows: VerifiedCommand[]) => {
			const row = rows.at(-2)?.result;
			if (row?.kind !== 'reset-adaptation' || !row.forecastEpoch.initialScaled.length)
				throw Error('Missing reset');
			row.forecastEpoch.initialScaled[0] = 1;
		},
	];
	for (const edit of variants) {
		const rows = structuredClone(history);
		edit(rows);
		expect(reconcile(game, rows).audit.status).toBe('mismatch');
	}
	const removed = state.entries.map((entry, i) => (i === 1 ? entryCore(entry) : entry));
	expect(decodeGuest(JSON.parse(encodeGuest(game, removed)))).toBeNull();
});

it('does not update forecasts on an idempotent retry or keep partial effects from an invalid day', async () => {
	const start = fresh();
	sessionStorage.setItem('retail.guest', encodeGuest(start, []));
	try {
		const setup = command(start, { ...bread, mode: 'adaptive', coverageDays: 3 }, 1);
		const result = await playGuest(setup);
		if ('error' in result) throw Error(result.error);
		const { game } = result;
		const adv = command(game, { kind: 'advance', day: 1 }, null);
		const day = await playGuest(adv);
		const bytes = sessionStorage.getItem('retail.guest');
		if ('error' in day) throw Error(day.error);
		expect(current(day.game).count).toBe(1);
		expect(await playGuest(adv)).toEqual(day);
		expect(sessionStorage.getItem('retail.guest')).toBe(bytes);
		const before = structuredClone(game);
		expect(execute(game, adv, fakeDemand(game, -1, 0))).toEqual({ error: 'overflow' });
		expect(game).toEqual(before);
	} finally {
		sessionStorage.removeItem('retail.guest');
	}
});
