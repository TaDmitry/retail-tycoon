import {
	attraction,
	capital,
	createGame,
	decodeGame,
	decodeGuest,
	encodeGuest,
	type Entry,
	entryCore,
	execute,
	type Game,
	type Intent,
	observe,
	pack,
	priceMetrics,
	profit,
	quote,
	settle,
	validReports,
} from '@retail-tycoon/game-core';
import { expect, it } from 'vitest';

import { playGuest, readGuest } from './index';

function start() {
	return createGame(crypto.randomUUID(), crypto.randomUUID(), 2);
}
function command(game: Game, intent: Intent) {
	return {
		...intent,
		revision: game.revision,
		outletId: 1,
		gameId: game.id,
		commandId: crypto.randomUUID(),
	};
}
const bread = { productId: 'bread', quantity: 100, unitCents: 100 };
it('buys at verified prices and rejects the entire basket on any error', () => {
	const game = start();
	const cmd = command(game, { kind: 'buy', lines: [bread] });
	const result = execute(game, cmd);
	if ('error' in result) throw Error(result.error);
	expect(result.game.businessCents).toBe(990000);
	expect(result.game.outlets[0].stock[0]).toMatchObject({ quantity: 100, totalCostCents: 10000 });
	expect(capital(result.game.businessCents, result.game.outlets[0].stock)).toBe(1000000);
	expect(profit(0, 0).netCents).toBe(0);
	expect(
		priceMetrics(
			{ productId: 'bread', quantity: 100, totalCostCents: 10000, retailCents: 125 },
			125
		)
	).toEqual({ below: false, markup: 0.25, margin: 0.2 });
	for (const quantity of [0, -1, 0.1, NaN, Infinity, Number.MAX_VALUE])
		expect(quote(game, [{ ...bread, quantity }])).toBe('quantityError');
	expect(quote(game, [bread, bread])).toBe('product');
	expect(quote(game, [bread, { ...bread, productId: 'missing' }])).toBe('product');
	expect(quote(game, [{ ...bread, unitCents: 99 }])).toBe('quote');
	expect(quote(game, [{ ...bread, quantity: 501 }])).toBe('capacity');
	expect(quote({ ...game, businessCents: 9999 }, [bread])).toBe('funds');
	expect(
		execute(
			{ ...game, revision: Number.MAX_SAFE_INTEGER },
			{ ...cmd, revision: Number.MAX_SAFE_INTEGER }
		)
	).toEqual({ error: 'overflow' });
	expect(() => capital(Number.MAX_SAFE_INTEGER, result.game.outlets[0].stock)).toThrow(RangeError);
	expect(game.businessCents).toBe(1000000);
	expect(game.outlets[0].stock[0]?.quantity).toBe(0);
});
it('restores a v2 opening, accumulates actual costs and checks the immutable guest ledger', async () => {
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
		...legacy
	} = start();
	outlet.stock[0] = {
		productId: 'bread',
		quantity: 50,
		totalCostCents: 4000,
		retailCents: 134,
	};
	const v2 = { ...legacy, outlet, format: 2, revision: 11, businessCents: 996000, operations: [] };
	const game = decodeGame(v2);
	if (!game) throw Error('Expected v2');
	expect(game).toMatchObject({
		revision: 11,
		businessCents: 996000,
		opening: { revision: 11 },
		outlets: [v2.outlet],
	});
	expect(decodeGame({ ...v2, operations: [1] })).toBeNull();
	sessionStorage.setItem('retail.guest', JSON.stringify(v2));
	try {
		const cmd = command(game, { kind: 'buy', lines: [bread] });
		const result = await playGuest(cmd);
		if ('error' in result) throw Error(result.error);
		expect(result.game.outlets[0].stock[0]).toMatchObject({
			quantity: 150,
			totalCostCents: 14000,
			retailCents: 134,
		});
		const price = command(result.game, { kind: 'price', productId: 'bread', retailCents: 50 });
		for (const retailCents of [0, 0.5, Infinity, 100001])
			expect(
				execute(result.game, { ...price, kind: 'price', productId: 'bread', retailCents })
			).toEqual({ error: 'priceError' });
		const changed = await playGuest(price);
		expect(changed).toMatchObject({ game: { revision: 13 } });
		expect(await playGuest(cmd)).toEqual(changed);
		expect(await playGuest({ ...cmd, revision: 13 })).toEqual({ error: 'reuse' });
		const slot = await readGuest();
		if (slot.kind !== 'saved') throw Error('Missing guest');
		expect(slot.game.outlets[0].stock[0]).toMatchObject({ totalCostCents: 14000, retailCents: 50 });
		const saved = decodeGuest(JSON.parse(slot.raw));
		expect(saved?.entries.map(entryCore)).toEqual([
			[cmd.commandId, 'buy', [['bread', 100, 100]]],
			[price.commandId, 'price', 'bread', 134, 50],
		]);
		expect(decodeGuest(JSON.parse(encodeGuest(slot.game, [])))).toBeNull();
		expect(decodeGuest(JSON.parse(slot.raw.replace('134,50', '133,50')))).toBeNull();
	} finally {
		sessionStorage.removeItem('retail.guest');
	}
});
function apply(game: Game, intent: Intent) {
	const result = execute(game, command(game, intent));
	if ('error' in result) throw Error(result.error);
	return result.game;
}
it('settles example A exactly, allows losses and never restates a past sale', () => {
	const loaded = apply(start(), { kind: 'buy', lines: [bread] });
	const demand = loaded.outlets[0].stock.map((row) => (row.productId === 'bread' ? 20 : 0));
	const sales = { visitors: 80, buyers: 20, demand };
	const { game, effect } = settle(loaded, sales);
	expect(effect.report).toMatchObject({
		sold: 20,
		revenueCents: 2500,
		costCents: 2000,
		grossCents: 500,
	});
	expect(game.businessCents).toBe(992500);
	expect(game.outlets[0].stock[0]).toMatchObject({ quantity: 80, totalCostCents: 8000 });
	expect(capital(game.businessCents, game.outlets[0].stock)).toBe(1000500);
	const changed = apply(game, { kind: 'price', productId: 'bread', retailCents: 1 });
	expect(settle(changed, sales).effect.report.grossCents).toBe(-1980);
	expect(changed.reports[0]?.revenueCents).toBe(2500);
	expect(effect.lines[0]).toEqual(['bread', 20, 20, 125, 2000]);
	expect(() => settle({ ...loaded, businessCents: Number.MAX_SAFE_INTEGER }, sales)).toThrow(
		RangeError
	);
	const huge = {
		...effect.report,
		revenueCents: Number.MAX_SAFE_INTEGER,
		cashCents: Number.MAX_SAFE_INTEGER,
		grossCents: Number.MAX_SAFE_INTEGER - 2000,
	};
	expect(validReports([huge])).toBe(true);
	expect(validReports([huge, { ...effect.report, day: 2 }])).toBe(false);
});
it('samples demand independently of stock, with bounded price response and stable traffic', () => {
	const game = { ...start(), seed: '00000000-0000-4000-8000-000000000001' };
	const initial = observe(game);
	expect(initial).toEqual({
		visitors: 86,
		buyers: 0,
		demand: [14, 11, 7, 5, 4, 3, 6, 5, 9, 7, 7, 10, 10, 4],
	});
	const empty = apply(game, { kind: 'advance', day: 1 });
	expect(empty.reports[0]).toMatchObject({
		sold: 0,
		revenueCents: 0,
		buyers: 0,
		unmet: initial.demand.reduce((a, b) => a + b, 0),
	});
	const loaded = apply(game, {
		kind: 'buy',
		lines: [
			{ ...bread, quantity: 2 },
			{ productId: 'milk', quantity: 50, unitCents: 120 },
		],
	});
	const observation = observe(loaded);
	expect(observation.demand).toEqual(initial.demand);
	const traded = apply(loaded, { kind: 'advance', day: 1 });
	expect(traded.reports[0]?.sold).toBe(9);
	expect(traded.outlets[0].stock[0]).toMatchObject({ quantity: 0, totalCostCents: 0 });
	expect(apply(loaded, { kind: 'advance', day: 1 })).toEqual(traded);
	const demandAt = (retailCents: number) =>
		observe(apply(game, { kind: 'price', productId: 'bread', retailCents })).demand[0] ?? 0;
	expect([80, 125, 200, 300].map((price) => attraction(price, 100))).toEqual([1.2, 0.75, 0, 0]);
	expect(demandAt(100)).toBeGreaterThan(demandAt(157));
	expect(demandAt(250)).toBe(0);
});
it('preserves capital and complete replay across all 365 days, including multi-item receipts', () => {
	let game = start();
	const entries: Entry[] = [];
	let earned = 0;
	const post = (intent: Intent) => {
		const cmd = command(game, intent);
		const result = execute(game, cmd);
		if ('error' in result) throw Error(result.error);
		entries.push(pack(cmd, result.effect));
		game = result.game;
		if (result.effect.kind === 'advance')
			earned += result.effect.report.netCents ?? result.effect.report.grossCents;
		expect(capital(game.businessCents, game.outlets[0].stock)).toBe(1000000 + earned);
	};
	for (let day = 1; day <= 365; day++) {
		const lines = game.outlets[0].stock.slice(0, 2).flatMap((row) =>
			row.quantity < 40
				? [
						{
							productId: row.productId,
							quantity: 40 - row.quantity,
							unitCents: row.productId === 'bread' ? 100 : 50,
						},
					]
				: []
		);
		if (lines.length) post({ kind: 'buy', lines });
		post({ kind: 'advance', day });
	}
	expect(game.reports.some((report) => report.sold > report.purchases)).toBe(true);
	expect(game.status).toBe('complete');
	expect(game.day).toBe(365);
	expect(game.reports).toHaveLength(365);
	expect(decodeGame(game)).toEqual(game);
	expect(decodeGuest(JSON.parse(encodeGuest(game, entries)))?.game).toEqual(game);
	expect(execute(game, command(game, { kind: 'advance', day: 365 }))).toEqual({
		error: 'finished',
	});
	expect(decodeGame({ ...game, day: 366 })).toBeNull();
	expect(decodeGame({ ...game, businessCents: game.businessCents + 1 })).toBeNull();
});
it('rejects reused day IDs and stale new commands without changing guest bytes', async () => {
	const game = start();
	sessionStorage.setItem('retail.guest', encodeGuest(game, []));
	try {
		const first = command(game, { kind: 'advance', day: 1 });
		const result = await playGuest(first);
		if ('error' in result) throw Error(result.error);
		const raw = sessionStorage.getItem('retail.guest');
		expect(await playGuest(first)).toEqual(result);
		expect(await playGuest({ ...first, kind: 'advance', day: 2 })).toEqual({ error: 'reuse' });
		expect(await playGuest(command(result.game, { kind: 'advance', day: 1 }))).toEqual({
			error: 'changed',
		});
		expect(sessionStorage.getItem('retail.guest')).toBe(raw);
		const saved = decodeGuest(JSON.parse(raw ?? 'null'));
		const packed = saved?.entries[0];
		const entry = packed && entryCore(packed);
		if (entry?.[1] !== 'advance' || !entry[4][0]) throw Error('Missing day');
		entry[4][0][4] = 1;
		expect(decodeGuest(JSON.parse(encodeGuest(result.game, packed ? [packed] : [])))).toBeNull();
	} finally {
		sessionStorage.removeItem('retail.guest');
	}
});
