import {
	averageCostCents,
	catalog,
	categories,
	createGame,
	createOutlet,
	decodeGame,
	encodeGuest,
	FORMAT,
	isGame,
	issueStock,
	kioskCatalog,
	receiveStock,
} from '@retail-tycoon/game-core';
import { expect, it } from 'vitest';

import { readGuest, startGuest } from './index';

it('allows only the common starting position, rejects extra keys and stale guest writes', async () => {
	const game = createGame(crypto.randomUUID(), crypto.randomUUID());
	expect(game).toMatchObject({
		day: 1,
		start: { campaignDays: 365 },
		businessCents: 1000000,
		personalCents: 0,
		opening: null,
		outlets: [{ type: 'kiosk', tenure: 'rented' }],
	});
	expect(isGame(game)).toBe(true);
	for (const patch of [
		{ day: 2 },
		{ businessCents: 0.01 },
		{ personalCents: Number.MAX_VALUE },
		{ extra: true },
		{ operations: [1] },
		{ id: 'bad' },
		{ start: {} },
		{ format: game.format + 1 },
	])
		expect(isGame({ ...game, ...patch })).toBe(false);
	sessionStorage.setItem('retail.guest', encodeGuest(game, []));
	expect(await startGuest(null)).toBe('changed');
	expect(await readGuest()).toMatchObject({ kind: 'saved', game });
	sessionStorage.removeItem('retail.guest');
});

it('keeps a canonical catalog and independent empty stock initialized from market prices', () => {
	expect(catalog).toHaveLength(20);
	expect(new Set(catalog.map((product) => product.id)).size).toBe(20);
	expect(
		catalog.every(
			(product) => Object.hasOwn(categories, product.category) && product.name.en && product.name.ru
		)
	).toBe(true);
	expect(kioskCatalog.map((p) => [p.costCents, p.marketCents])).toEqual([
		[100, 125],
		[50, 75],
		[120, 160],
		[300, 400],
		[350, 475],
		[250, 340],
		[150, 200],
		[100, 140],
		[40, 65],
		[100, 150],
		[80, 120],
		[90, 130],
		[70, 110],
		[300, 420],
	]);
	const first = createOutlet(1),
		second = createOutlet(2);
	expect(first.stock.map((r) => [r.quantity, r.totalCostCents, r.retailCents])).toEqual(
		kioskCatalog.map((p) => [0, 0, p.marketCents])
	);
	const position = first.stock[0];
	if (!position) throw Error('Missing position');
	position.quantity = 3;
	expect(second.stock[0]?.quantity).toBe(0);
});

it('values integer receipts and issues without losing the remaining cents', () => {
	const initial = { quantity: 0, totalCostCents: 0 };
	const stock = receiveStock(receiveStock(initial, 100, 100), 50, 80);
	expect(stock).toEqual({ quantity: 150, totalCostCents: 14000 });
	expect(averageCostCents(stock)).toBe(93);
	expect(averageCostCents(initial)).toBeNull();
	const a = issueStock(stock, 49);
	expect(a.issuedCents).toBe(4573);
	const b = issueStock(a.remaining, 100);
	const c = issueStock(b.remaining, 1);
	expect(a.issuedCents + b.issuedCents + c.issuedCents).toBe(14000);
	expect(c.remaining).toEqual(initial);
	const large = { quantity: Number.MAX_SAFE_INTEGER, totalCostCents: Number.MAX_SAFE_INTEGER };
	expect(issueStock(large, large.quantity - 1).remaining).toEqual({
		quantity: 1,
		totalCostCents: 1,
	});
	expect(() => receiveStock(initial, 2, Number.MAX_SAFE_INTEGER)).toThrow(RangeError);
	expect(() => receiveStock(initial, 1.5, 1)).toThrow(RangeError);
	expect(() => issueStock(stock, -1)).toThrow(RangeError);
	expect(() => averageCostCents({ quantity: 0, totalCostCents: 1 })).toThrow(RangeError);
});

it('reads a valid v1 snapshot without destroying it and rejects damaged inventory', async () => {
	const id = crypto.randomUUID(),
		seed = crypto.randomUUID();
	const current = createGame(id, seed);
	const {
		reports,
		opening,
		rentFromRevision,
		outlets,
		expansionCents,
		rules,
		adaptFromRevision,
		forecastBasis,
		forecasts,
		economyVersion,
		marketingCents,
		campaign,
		freePlay,
		...legacyBase
	} = current;
	const legacy = {
		...legacyBase,
		operations: [],
		format: 1,
		stock: [],
		outlet: { id: 1, type: 'kiosk', tenure: 'rented' },
	};
	const raw = JSON.stringify(legacy);
	sessionStorage.setItem('retail.guest', raw);
	try {
		expect(await readGuest()).toEqual({
			kind: 'saved',
			raw,
			game: { ...current, economyVersion: 1 },
		});
		expect(sessionStorage.getItem('retail.guest')).toBe(raw);
		expect(decodeGame({ ...legacy, day: 2 })).toBeNull();
		expect(decodeGame({ ...legacy, format: FORMAT + 1 })).toBeNull();
		const slot = current.outlets[0].stock[0];
		if (!slot) throw Error('Missing stock');
		for (const patch of [
			{ quantity: -1 },
			{ quantity: 0.5 },
			{ quantity: 501 },
			{ totalCostCents: 1 },
			{ retailCents: 0 },
			{ retailCents: Number.MAX_SAFE_INTEGER + 1 },
		]) {
			expect(
				decodeGame({
					...current,
					outlets: [
						{
							...current.outlets[0],
							stock: [{ ...slot, ...patch }, ...current.outlets[0].stock.slice(1)],
						},
					],
				})
			).toBeNull();
		}
	} finally {
		sessionStorage.removeItem('retail.guest');
	}
});
