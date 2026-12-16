import {
	type AdaptationFilter,
	type AdaptationView,
	type AdvanceCommand,
	type AdvanceReceipt,
	advanceReceipt,
	type AutomationFilter,
	type AutomationView,
	type Command,
	createGame,
	currentEconomyVersion,
	type Effect,
	encodeGuest,
	type Entry,
	type EventFilter,
	type EventView,
	execute,
	type Failure,
	failures,
	type FinanceFilter,
	type FinanceView,
	FORMAT,
	type Game,
	inspectGuest,
	isAdvanceReceipt,
	isCommand,
	isGame,
	localAdaptation,
	localAutomation,
	localEvents,
	localFinance,
	localSupplies,
	matches,
	pack,
	record,
	type SupplyFilter,
	type SupplyView,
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
			game.format !== 8 &&
			game.format !== 7 &&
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
		const game = createGame(crypto.randomUUID(), crypto.randomUUID(), currentEconomyVersion);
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
type GuestResult = Extract<ChangeResult, { error: string }> | { game: Game; effect: Effect };

interface AcceptedGuest {
	intent: Command;
	result: Effect;
}

interface GuestProgress {
	raw: string;
	game: Game;
	entries: readonly Entry[];
	accepted: Map<string, AcceptedGuest>;
}

interface GuestCursor {
	progress?: GuestProgress;
}

export function playGuest(cmd: Command): ChangeResult {
	const result = applyGuest(cmd);
	return 'error' in result ? result : { game: result.game };
}

function applyGuest(cmd: Command, cursor?: GuestCursor): GuestResult {
	const cached = cursor?.progress;
	// An unsuccessful step must not leave a reusable in-memory cursor.
	if (cursor) delete cursor.progress;
	try {
		if (!isCommand(cmd)) return { error: 'invalid' };
		const raw = sessionStorage.getItem(key);
		if (!raw || (cached && cached.raw !== raw)) return { error: 'changed' };
		const restored = cached ? undefined : inspectGuest(JSON.parse(raw), cmd.commandId);
		const saved = cached ?? restored;
		if (!saved) return { error: 'invalid' };
		if (saved.game.id !== cmd.gameId) return { error: 'changed' };
		if (restored?.audit.status === 'mismatch') return { error: 'inconsistent' };
		const previous =
			cached?.accepted.get(cmd.commandId) ??
			(restored?.prior
				? restored.commands.find((entry) => entry.commandId === cmd.commandId)
				: undefined);
		if (restored?.prior && !previous) return { error: 'inconsistent' };
		const accepted = cursor
			? (cached?.accepted ??
				new Map<string, AcceptedGuest>(restored?.commands.map((entry) => [entry.commandId, entry])))
			: undefined;
		if (previous) {
			if (!matches(previous.intent, cmd)) return { error: 'reuse' };
			if (cursor && accepted)
				cursor.progress = { raw, game: saved.game, entries: saved.entries, accepted };
			return { game: saved.game, effect: previous.result };
		}
		const result = execute(saved.game, cmd);
		if ('error' in result) return result;
		const packed = pack(cmd, result.effect);
		const entries = [...saved.entries, packed];
		const next = encodeGuest(result.game, entries);
		if (sessionStorage.getItem(key) !== raw) return { error: 'changed' };
		sessionStorage.setItem(key, next);
		if (cursor && accepted) {
			accepted.set(cmd.commandId, { intent: { ...cmd }, result: result.effect });
			cursor.progress = { raw: next, game: result.game, entries, accepted };
		}
		return { game: result.game, effect: result.effect };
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

export type AdvanceStepResult =
	{ receipt: AdvanceReceipt } | Extract<ChangeResult, { error: string }>;

/** Keep a verified guest cursor only for this explicit execution, never across reload or retry. */
export function advanceSteps(mode: 'guest' | 'account', signal?: AbortSignal) {
	if (mode === 'account') return (cmd: AdvanceCommand) => playAccountAdvance(cmd, signal);
	const cursor: GuestCursor = {};
	return (cmd: AdvanceCommand): Promise<AdvanceStepResult> => {
		const result = applyGuest(cmd, cursor);
		return Promise.resolve(
			'error' in result
				? result
				: result.effect.kind !== 'advance'
					? { error: 'inconsistent' }
					: { receipt: advanceReceipt(result.game, cmd, result.effect) }
		);
	};
}

async function playAccountAdvance(
	cmd: AdvanceCommand,
	signal?: AbortSignal
): Promise<AdvanceStepResult> {
	try {
		const response = await fetch('/api/v1/game/advance-step', {
			method: 'POST',
			cache: 'no-store',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(cmd),
			signal,
		});
		if (response.status === 401) return { error: 'expired' };
		if (response.status === 412) return { error: 'changed' };
		const data: unknown = await response.json();
		if (record(data)) {
			if (response.status === 422) {
				const failure = failures.find((item) => item === data.code);
				if (failure) return { error: failure };
			}
			const receipt = data.receipt;
			if (
				response.ok &&
				isAdvanceReceipt(receipt) &&
				receipt.gameId === cmd.gameId &&
				receipt.commandId === cmd.commandId &&
				receipt.day === cmd.day &&
				receipt.committedRevision === cmd.revision + 1
			)
				return { receipt };
		}
	} catch {
		/* An uncertain result is retried with exactly the original command. */
	}
	return { error: 'network' };
}

async function readView<View extends { version: string }>(
	path: 'finance' | 'automation' | 'adaptation' | 'supplies' | 'events',
	mode: 'guest' | 'account',
	game: Game,
	filter: FinanceFilter | AutomationFilter | AdaptationFilter | SupplyFilter | EventFilter,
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

export function readSupplies(
	mode: 'guest' | 'account',
	game: Game,
	filter: SupplyFilter,
	signal: AbortSignal
): Promise<SupplyView> {
	return readView('supplies', mode, game, filter, signal, (saved) =>
		localSupplies(saved.game, saved.commands, saved.audit, filter)
	);
}

export function readEvents(
	mode: 'guest' | 'account',
	game: Game,
	filter: EventFilter,
	signal: AbortSignal
): Promise<EventView> {
	return readView('events', mode, game, filter, signal, (saved) =>
		localEvents(saved.game, saved.commands, saved.audit, filter)
	);
}
