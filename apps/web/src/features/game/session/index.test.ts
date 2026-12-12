import { createGame, isGame } from '@retail-tycoon/game-core';
import { expect, it } from 'vitest';

import { readGuest, startGuest } from './index';

it('allows only the common starting position, rejects extra keys and stale guest writes', () => {
	const game = createGame(crypto.randomUUID(), crypto.randomUUID());
	expect(game).toMatchObject({
		day: 1,
		start: { campaignDays: 365 },
		businessCents: 1000000,
		personalCents: 0,
		stock: [],
		operations: [],
		outlet: { type: 'kiosk', tenure: 'rented' },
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
		{ format: 2 },
	])
		expect(isGame({ ...game, ...patch })).toBe(false);
	sessionStorage.setItem('retail.guest', JSON.stringify(game));
	expect(startGuest(null)).toBe('changed');
	expect(readGuest()).toMatchObject({ kind: 'saved', game });
	sessionStorage.removeItem('retail.guest');
});
