import {
	type AdaptationFilter,
	type AdaptationView,
	type AutomationFilter,
	type AutomationView,
	type Command,
	createGame,
	encodeGuest,
	execute,
	type Failure,
	failures,
	type FinanceFilter,
	type FinanceView,
	FORMAT,
	type Game,
	inspectGuest,
	isCommand,
	isGame,
	localAdaptation,
	localAutomation,
	localFinance,
	matches,
	pack,
	record,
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
		const current = inspectGuest(game);
		if (current) return { kind: 'saved', game: current.game, raw };
		if (
			typeof game === 'object' &&
			game !== null &&
			'format' in game &&
			game.format !== FORMAT &&
			game.format !== 6 &&
			game.format !== 5 &&
			game.format !== 4 &&
			game.format !== 3 &&
			game.format !== 2 &&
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
		sessionStorage.setItem(key, encodeGuest(game, []));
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
			isGame(data.game, false) &&
			(action?.kind !== 'continue' || action.saveVersion === version(data.game))
		)
			return data.game;
	}
	throw new Error('Unexpected game state');
}

export type ChangeResult =
	{ game: Game } | { error: Failure | 'blocked' | 'quota' | 'expired' | 'network' | 'invalid' };
export function playGuest(cmd: Command): ChangeResult {
	try {
		if (!isCommand(cmd)) return { error: 'invalid' };
		const raw = sessionStorage.getItem(key);
		if (!raw) return { error: 'changed' };
		const saved = inspectGuest(JSON.parse(raw), cmd.commandId);
		if (!saved) return { error: 'invalid' };
		if (saved.game.id !== cmd.gameId) return { error: 'changed' };
		if (saved.audit.status === 'mismatch') return { error: 'inconsistent' };
		if (saved.prior) return matches(saved.prior, cmd) ? { game: saved.game } : { error: 'reuse' };
		const result = execute(saved.game, cmd);
		if ('error' in result) return result;
		saved.entries.push(pack(cmd, result.effect));
		const next = encodeGuest(result.game, saved.entries);
		if (sessionStorage.getItem(key) !== raw) return { error: 'changed' };
		sessionStorage.setItem(key, next);
		return { game: result.game };
	} catch (error) {
		return {
			error:
				error instanceof SyntaxError
					? 'invalid'
					: error instanceof DOMException && error.name === 'QuotaExceededError'
						? 'quota'
						: 'blocked',
		};
	}
}
export async function playAccount(cmd: Command): Promise<ChangeResult> {
	try {
		const response = await fetch('/api/v1/game', {
			method: 'POST',
			cache: 'no-store',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(cmd),
		});
		if (response.status === 401) return { error: 'expired' };
		if (response.status === 412) return { error: 'changed' };
		const data: unknown = await response.json();
		if (record(data)) {
			if (response.status === 422) {
				const failure = failures.find((item) => item === data.code);
				if (failure) return { error: failure };
			}
			if (
				response.ok &&
				isGame(data.game) &&
				data.game.id === cmd.gameId &&
				data.game.revision > cmd.revision
			)
				return { game: data.game };
		}
	} catch {
		/* A retry must reuse the same command if the response was lost. */
	}
	return { error: 'network' };
}

async function readView<View extends { version: string }>(
	path: 'finance' | 'automation' | 'adaptation',
	mode: 'guest' | 'account',
	game: Game,
	filter: FinanceFilter | AutomationFilter | AdaptationFilter,
	signal: AbortSignal,
	project: (saved: NonNullable<ReturnType<typeof inspectGuest>>) => View
): Promise<View> {
	const expected = version(game);
	if (mode === 'guest') {
		const raw = sessionStorage.getItem(key);
		const saved = raw ? inspectGuest(JSON.parse(raw)) : null;
		if (!saved) throw new Error('View unavailable');
		if (version(saved.game) !== expected) throw new Error('changed');
		return project(saved);
	}
	const params = new URLSearchParams();
	params.set('version', expected);
	for (const [key, value] of Object.entries(filter)) params.set(key, String(value));
	const response = await fetch('/api/v1/game/' + path + '?' + params.toString(), {
		signal,
		cache: 'no-store',
	});
	if (!response.ok) throw new Error(response.status === 412 ? 'changed' : 'View unavailable');
	const data = (await response.json()) as View;
	if (data.version !== expected) throw new Error('changed');
	return data;
}

export function readFinance(
	mode: 'guest' | 'account',
	game: Game,
	filter: FinanceFilter,
	signal: AbortSignal
): Promise<FinanceView> {
	return readView('finance', mode, game, filter, signal, (saved) =>
		localFinance(saved.game, saved.commands, saved.audit, filter)
	);
}

export function readAutomation(
	mode: 'guest' | 'account',
	game: Game,
	filter: AutomationFilter,
	signal: AbortSignal
): Promise<AutomationView> {
	return readView('automation', mode, game, filter, signal, (saved) =>
		localAutomation(saved.game, saved.commands, saved.audit, filter)
	);
}

export function readAdaptation(
	mode: 'guest' | 'account',
	game: Game,
	filter: AdaptationFilter,
	signal: AbortSignal
): Promise<AdaptationView> {
	return readView('adaptation', mode, game, filter, signal, (saved) =>
		localAdaptation(saved.game, saved.commands, saved.audit, filter)
	);
}
