import {
	createGame,
	decodeGame,
	FORMAT,
	type Game,
	isGame,
	version,
} from '@retail-tycoon/game-core';

const key = 'retail.guest';
export type GuestSlot =
	| { raw: null; kind: 'empty' | 'blocked' }
	| { raw: string; kind: 'invalid' | 'incompatible' }
	| { raw: string; kind: 'saved'; game: Game };
export function readGuest(): GuestSlot {
	let raw;
	try {
		raw = sessionStorage.getItem(key);
	} catch {
		return { kind: 'blocked', raw: null };
	}
	if (raw === null) return { kind: 'empty', raw };
	try {
		const game: unknown = JSON.parse(raw);
		const current = decodeGame(game);
		if (current) return { kind: 'saved', game: current, raw };
		if (
			typeof game === 'object' &&
			game !== null &&
			'format' in game &&
			game.format !== FORMAT &&
			game.format !== 1
		)
			return { kind: 'incompatible', raw };
	} catch {
		/* Keep the original until explicit confirmation. */
	}
	return { kind: 'invalid', raw };
}
export function startGuest(expected: string | null) {
	const slot = readGuest();
	if (slot.kind === 'blocked') return 'blocked';
	if (slot.raw !== expected) return 'changed';
	try {
		const game = createGame(crypto.randomUUID(), crypto.randomUUID());
		sessionStorage.setItem(key, JSON.stringify(game));
		return 'ok';
	} catch (error) {
		return error instanceof DOMException && error.name === 'QuotaExceededError'
			? 'quota'
			: 'blocked';
	}
}

export type AccountAction =
	{ kind: 'start' } | { kind: 'continue' | 'replace'; saveVersion: string };
export async function accountGame(
	action?: AccountAction,
	signal?: AbortSignal
): Promise<Game | null> {
	const response = await fetch('/api/v1/game', {
		cache: 'no-store',
		signal,
		...(action && action.kind !== 'continue'
			? {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(action),
				}
			: {}),
	});
	if (!response.ok) throw new Error('Game request failed');
	const data: unknown = await response.json();
	if (typeof data === 'object' && data !== null && 'game' in data) {
		if (!action && data.game === null) return null;
		if (
			isGame(data.game) &&
			(action?.kind !== 'continue' || action.saveVersion === version(data.game))
		)
			return data.game;
	}
	throw new Error('Unexpected game state');
}
