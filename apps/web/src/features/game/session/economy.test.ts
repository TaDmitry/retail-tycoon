import {
	capital,
	createGame,
	decodeGame,
	decodeGuest,
	encodeGuest,
	execute,
	type Game,
	type Intent,
	priceMetrics,
	profit,
	quote,
} from '@retail-tycoon/game-core';
import { expect, it } from 'vitest';

import { playGuest, readGuest } from './index';

function start() {
	return createGame(crypto.randomUUID(), crypto.randomUUID());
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
	expect(result.game.outlet.stock[0]).toMatchObject({ quantity: 100, totalCostCents: 10000 });
	expect(capital(result.game.businessCents, result.game.outlet.stock)).toBe(1000000);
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
	expect(() => capital(Number.MAX_SAFE_INTEGER, result.game.outlet.stock)).toThrow(RangeError);
	expect(game.businessCents).toBe(1000000);
	expect(game.outlet.stock[0]?.quantity).toBe(0);
});
it('restores a v2 opening, accumulates actual costs and checks the immutable guest ledger', () => {
	const { opening, ...legacy } = start();
	legacy.outlet.stock[0] = {
		productId: 'bread',
		quantity: 50,
		totalCostCents: 4000,
		retailCents: 134,
	};
	const v2 = { ...legacy, format: 2, revision: 11, businessCents: 996000, operations: [] };
	const game = decodeGame(v2);
	if (!game) throw Error('Expected v2');
	expect(game).toMatchObject({
		revision: 11,
		businessCents: 996000,
		opening: { revision: 11 },
		outlet: v2.outlet,
	});
	expect(decodeGame({ ...v2, operations: [1] })).toBeNull();
	sessionStorage.setItem('retail.guest', JSON.stringify(v2));
	try {
		const cmd = command(game, { kind: 'buy', lines: [bread] });
		const result = playGuest(cmd);
		if ('error' in result) throw Error(result.error);
		expect(result.game.outlet.stock[0]).toMatchObject({
			quantity: 150,
			totalCostCents: 14000,
			retailCents: 134,
		});
		const price = command(result.game, { kind: 'price', productId: 'bread', retailCents: 50 });
		for (const retailCents of [0, 0.5, Infinity, 100001])
			expect(
				execute(result.game, { ...price, kind: 'price', productId: 'bread', retailCents })
			).toEqual({ error: 'priceError' });
		const changed = playGuest(price);
		expect(changed).toMatchObject({ game: { revision: 13 } });
		expect(playGuest(cmd)).toEqual(changed);
		expect(playGuest({ ...cmd, revision: 13 })).toEqual({ error: 'reuse' });
		const slot = readGuest();
		if (slot.kind !== 'saved') throw Error('Missing guest');
		expect(slot.game.outlet.stock[0]).toMatchObject({ totalCostCents: 14000, retailCents: 50 });
		const saved = decodeGuest(JSON.parse(slot.raw));
		expect(saved?.entries).toEqual([
			[cmd.commandId, 'buy', [['bread', 100, 100]]],
			[price.commandId, 'price', 'bread', 134, 50],
		]);
		expect(decodeGuest(JSON.parse(encodeGuest(slot.game, [])))).toBeNull();
		expect(decodeGuest(JSON.parse(slot.raw.replace('134,50', '133,50')))).toBeNull();
	} finally {
		sessionStorage.removeItem('retail.guest');
	}
});
