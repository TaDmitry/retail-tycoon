// @vitest-environment node
import { createGame, encodeGuest } from '@retail-tycoon/game-core';
import { expect, it, vi } from 'vitest';

import { decodeGuestStorage, encodeGuestStorage, UnsupportedGuestEncoding } from './guest-storage';
import { playGuest, readGuest } from './index';

it('leaves an existing small save in its original JSON representation', async () => {
	const save = '{"format":9,"operations":[],"name":"Ларёк"}';

	await expect(encodeGuestStorage(save)).resolves.toBe(save);
	await expect(decodeGuestStorage(save)).resolves.toEqual({
		format: 9,
		operations: [],
		name: 'Ларёк',
	});
});

it('round-trips a large guest record in the same storage value without losing Unicode', async () => {
	const value = { format: 10, operations: ['товар'.repeat(510_000)] };
	const raw = JSON.stringify(value);
	const compressed = await encodeGuestStorage(raw);
	const byteLength = new TextEncoder().encode(raw).byteLength;

	expect(compressed.startsWith(`retail.guest:gzip1:${String(byteLength)}:`)).toBe(true);
	expect(compressed.length).toBeLessThan(raw.length / 10);
	await expect(decodeGuestStorage(compressed)).resolves.toEqual(value);
});

it('rejects a compressed save with incorrect length or damaged encoding', async () => {
	const raw = JSON.stringify({ format: 9, notes: 'sale'.repeat(5_000) });
	const compressed = await encodeGuestStorage(raw, true);
	const wrongLength = compressed.replace(/gzip1:\d+:/u, 'gzip1:8:');
	const payloadStart = compressed.lastIndexOf(':') + 1;

	expect(wrongLength).not.toBe(compressed);
	await expect(decodeGuestStorage(wrongLength)).rejects.toBeInstanceOf(SyntaxError);
	await expect(decodeGuestStorage(compressed.slice(0, payloadStart) + '!')).rejects.toBeInstanceOf(
		SyntaxError
	);
});

it('reports an unknown compression envelope instead of treating it as empty', async () => {
	await expect(decodeGuestStorage('retail.guest:gzip2:5:AAAA')).rejects.toBeInstanceOf(
		UnsupportedGuestEncoding
	);
});

it('keeps the currently saved state when two guest actions start against the same revision', async () => {
	const game = createGame(crypto.randomUUID(), crypto.randomUUID());
	const initial = await encodeGuestStorage(encodeGuest(game, []), true);
	let stored = initial;
	const writes: string[] = [];
	vi.stubGlobal('sessionStorage', {
		getItem: () => stored,
		setItem: (_key: string, newValue: string) => {
			stored = newValue;
			writes.push(newValue);
		},
	});
	const input = {
		kind: 'buy',
		gameId: game.id,
		revision: game.revision,
		outletId: 1,
		lines: [{ productId: 'bread', quantity: 10, unitCents: 100 }],
	} as const;
	try {
		const results = await Promise.all([
			playGuest({ ...input, lines: [...input.lines], commandId: crypto.randomUUID() }),
			playGuest({ ...input, lines: [...input.lines], commandId: crypto.randomUUID() }),
		]);
		expect(results.filter((result) => 'game' in result)).toHaveLength(1);
		expect(results).toContainEqual({ error: 'changed' });
		expect(writes).toHaveLength(1);
		expect(await readGuest()).toMatchObject({ kind: 'saved', game: { businessCents: 999_000 } });
	} finally {
		vi.unstubAllGlobals();
	}
});

it('shows the last verified prefix instead of totals from an inconsistent guest snapshot', async () => {
	const game = createGame(crypto.randomUUID(), crypto.randomUUID());
	const damaged = encodeGuest({ ...game, businessCents: game.businessCents + 100 }, []);
	vi.stubGlobal('sessionStorage', { getItem: () => damaged });
	try {
		expect(await readGuest()).toMatchObject({
			kind: 'saved',
			inconsistent: true,
			raw: damaged,
			game: { businessCents: game.businessCents, revision: game.revision },
		});
	} finally {
		vi.unstubAllGlobals();
	}
});
