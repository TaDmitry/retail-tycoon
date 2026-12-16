import {
	type AdvanceCommand,
	advanceReceipt,
	createGame,
	encodeGuest,
	execute,
} from '@retail-tycoon/game-core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readGuest } from '@/features/game/session';

import { createBulk, readBulk, runBulk } from './index';

const id = '00000000-0000-4000-8000-000000000009';
const seed = '00000000-0000-4000-8000-000000000001';
const guestKey = 'retail.guest';
const create = () => createGame(id, seed, 2);

function requestAction(opts?: RequestInit): AdvanceCommand {
	if (typeof opts?.body !== 'string') throw Error('Missing serialized command');
	return JSON.parse(opts.body) as AdvanceCommand;
}

async function loaded() {
	const stored = await readGuest();
	if (stored.kind !== 'saved') throw Error('Guest unavailable');
	return stored.game;
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	sessionStorage.clear();
});

describe('resumable game days', () => {
	it('finishes seven ordinary commands with the same engine results and per-day receipts', async () => {
		const initial = create();
		sessionStorage.setItem(guestKey, encodeGuest(initial, []));
		const plan = createBulk('guest', initial, 7);
		const result = await runBulk(plan, vi.fn());
		let expected = initial;
		for (const [index, commandId] of plan.commandIds.entries()) {
			const action: AdvanceCommand = {
				gameId: id,
				commandId,
				kind: 'advance',
				outletId: null,
				day: index + 1,
				revision: index + 1,
			};
			const outcome = execute(expected, action);
			if ('error' in outcome || outcome.effect.kind !== 'advance')
				throw Error('Single command failed');
			expected = outcome.game;
			expect(result.receipts[index]).toEqual(advanceReceipt(expected, action, outcome.effect));
		}
		expect(result.phase).toBe('complete');
		expect(await loaded()).toEqual(expected);
		expect(readBulk('guest', id)).toEqual(result);
	});

	it('keeps prior serialized guest days intact after a failed write, then resumes without skipping', async () => {
		const initial = create();
		sessionStorage.setItem(guestKey, encodeGuest(initial, []));
		const plan = createBulk('guest', initial, 7);
		const setItem = sessionStorage.setItem.bind(sessionStorage);
		let failed = true,
			beforeFailure: string | null = null;
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
			if (key === guestKey && failed && (JSON.parse(value) as { day: number }).day === 4) {
				beforeFailure = this.getItem(key);
				throw new DOMException('test quota', 'QuotaExceededError');
			}
			setItem(key, value);
		});
		const partial = await runBulk(plan, vi.fn());
		expect(partial).toMatchObject({ phase: 'paused', error: 'quota' });
		expect(partial.receipts.map((r) => r.day)).toEqual([1, 2]);
		expect(sessionStorage.getItem(guestKey)).toBe(beforeFailure);
		expect((await loaded()).day).toBe(3);
		failed = false;
		const result = await runBulk(partial, vi.fn());
		expect(result.phase).toBe('complete');
		expect(result.receipts.map((r) => r.commandId)).toEqual(plan.commandIds);
		expect((await loaded()).day).toBe(8);
	});

	it('reuses the same account UUID after a lost response and resumes using accepted receipts', async () => {
		let game = create();
		const plan = createBulk('account', game, 7);
		const completed = new Map<string, ReturnType<typeof advanceReceipt>>();
		const post = vi.fn<typeof fetch>((_input, opts) => {
			const action = requestAction(opts);
			const found = completed.get(action.commandId);
			if (found) return Promise.resolve(Response.json({ receipt: found }));
			const outcome = execute(game, action);
			if ('error' in outcome || outcome.effect.kind !== 'advance')
				throw Error('Account step failed');
			game = outcome.game;
			const receipt = advanceReceipt(game, action, outcome.effect);
			completed.set(action.commandId, receipt);
			if (game.day === 2) return Promise.reject(Error('Lost response after commit'));
			return Promise.resolve(Response.json({ receipt }));
		});
		vi.stubGlobal('fetch', post);
		const first = await runBulk(plan, vi.fn());
		expect(first).toMatchObject({ phase: 'paused', error: 'network', receipts: [] });
		expect(game.day).toBe(2);
		const reloaded = readBulk('account', id);
		expect(reloaded).toEqual(first);
		if (!reloaded) throw Error('Missing paused bulk plan');
		const result = await runBulk(reloaded, vi.fn());
		expect(result.phase).toBe('complete');
		expect(result.receipts.map((r) => r.commandId)).toEqual(plan.commandIds);
		expect(post).toHaveBeenCalledTimes(8);
		expect(post.mock.calls[0]?.[1]?.body).toEqual(post.mock.calls[1]?.[1]?.body);
		expect(game.day).toBe(8);
	});

	it('stops after the exact prior receipt if another account writer moved the current save', async () => {
		const game = create();
		const plan = createBulk('account', game, 30);
		const post = vi.fn<typeof fetch>((_input, opts) => {
			const action = requestAction(opts);
			const outcome = execute(game, action);
			if ('error' in outcome || outcome.effect.kind !== 'advance') throw Error('Expected real day');
			return Promise.resolve(
				Response.json({
					receipt: {
						...advanceReceipt(outcome.game, action, outcome.effect),
						currentRevision: 3,
						currentDay: 3,
					},
				})
			);
		});
		vi.stubGlobal('fetch', post);
		const result = await runBulk(plan, vi.fn());
		expect(result).toMatchObject({ phase: 'halted', error: 'changed' });
		expect(result.receipts.map((r) => r.committedRevision)).toEqual([2]);
		expect(post).toHaveBeenCalledTimes(1);
	});

	it('recovers a committed guest day even when saving only its cursor failed', async () => {
		const game = create();
		sessionStorage.setItem(guestKey, encodeGuest(game, []));
		const plan = createBulk('guest', game, 7);
		const setItem = sessionStorage.setItem.bind(sessionStorage);
		let failed = true;
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
			if (
				key === 'retail.bulk.v1.guest' &&
				failed &&
				(JSON.parse(value) as { receipts: unknown[] }).receipts.length === 1
			)
				throw new DOMException('test quota', 'QuotaExceededError');
			setItem(key, value);
		});
		const partial = await runBulk(plan, vi.fn());
		expect(partial).toMatchObject({ phase: 'paused', error: 'quota' });
		expect(partial.receipts).toHaveLength(1);
		expect((await loaded()).day).toBe(2);
		expect(readBulk('guest', id)?.receipts).toHaveLength(0);
		failed = false;
		const result = await runBulk(partial, vi.fn());
		expect(result.phase).toBe('complete');
		expect(result.receipts.map((r) => r.day)).toEqual([1, 2, 3, 4, 5, 6, 7]);
		expect((await loaded()).day).toBe(8);
	});
	it('does not reuse a verified cursor when the guest bytes change at the same revision', async () => {
		const game = create();
		sessionStorage.setItem(guestKey, encodeGuest(game, []));
		const plan = createBulk('guest', game, 7);
		let modified: string | undefined;
		const halted = await runBulk(plan, (current) => {
			if (current.receipts.length !== 1 || modified) return;
			const committed = sessionStorage.getItem(guestKey);
			if (!committed) throw Error('Missing serialized game');
			modified = committed + '\n';
			sessionStorage.setItem(guestKey, modified);
		});
		expect(halted).toMatchObject({ phase: 'halted', error: 'changed' });
		expect(halted.receipts.map(({ day }) => day)).toEqual([1]);
		expect((await loaded()).day).toBe(2);
		expect(sessionStorage.getItem(guestKey)).toBe(modified);
	});

	it('pauses between guest commits and deliberately re-verifies before resuming', async () => {
		const game = create();
		sessionStorage.setItem(guestKey, encodeGuest(game, []));
		const plan = createBulk('guest', game, 7);
		const abort = new AbortController();
		const paused = await runBulk(
			plan,
			(current) => {
				if (current.receipts.length === 2) abort.abort();
			},
			abort.signal
		);
		expect(paused).toMatchObject({ phase: 'paused' });
		expect(paused.receipts.map(({ day }) => day)).toEqual([1, 2]);
		const resumed = await runBulk(paused, vi.fn());
		expect(resumed.receipts.map(({ day }) => day)).toEqual([1, 2, 3, 4, 5, 6, 7]);
		expect((await loaded()).day).toBe(8);
	});

	it('recovers the final campaign receipt after losing its response without starting free play', async () => {
		let game = create();
		const advance = (action: AdvanceCommand) => {
			const outcome = execute(game, action);
			if ('error' in outcome || outcome.effect.kind !== 'advance')
				throw Error('Expected an accepted day');
			game = outcome.game;
			return advanceReceipt(game, action, outcome.effect);
		};
		while (game.day < 364)
			advance({
				gameId: id,
				commandId: crypto.randomUUID(),
				kind: 'advance',
				outletId: null,
				day: game.day,
				revision: game.revision,
			});
		const plan = createBulk('account', game, 7);
		let final: ReturnType<typeof advanceReceipt> | undefined;
		const post = vi.fn<typeof fetch>((_input, opts) => {
			const action = requestAction(opts);
			if (final?.commandId === action.commandId)
				return Promise.resolve(Response.json({ receipt: final }));
			const receipt = advance(action);
			if (receipt.day === 365) {
				final = receipt;
				return Promise.reject(Error('Lost final receipt'));
			}
			return Promise.resolve(Response.json({ receipt }));
		});
		vi.stubGlobal('fetch', post);
		const paused = await runBulk(plan, vi.fn());
		expect(paused).toMatchObject({ phase: 'paused', error: 'network' });
		expect(paused.receipts.map(({ day }) => day)).toEqual([364]);
		expect(game).toMatchObject({ status: 'complete', day: 365, freePlay: false });
		const reloaded = readBulk('account', id);
		if (!reloaded) throw Error('Missing terminal paused batch');
		const finished = await runBulk(reloaded, vi.fn());
		expect(finished).toMatchObject({ phase: 'complete', error: 'finished' });
		expect(finished.receipts.map(({ day }) => day)).toEqual([364, 365]);
		expect(post).toHaveBeenCalledTimes(3);
		expect(post.mock.calls[1]?.[1]?.body).toEqual(post.mock.calls[2]?.[1]?.body);
	});
});
