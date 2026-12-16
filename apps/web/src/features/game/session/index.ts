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

import {
	decodeGuestStorage,
	encodeGuestStorage,
	guestStorageNearLimit,
	isPackedGuestStorage,
	UnsupportedGuestEncoding,
} from './guest-storage';

const key = 'retail.guest';
export type GuestSlot =
	| { raw: null; kind: 'empty' | 'blocked' }
	| { raw: string; kind: 'invalid' | 'incompatible' }
	| { raw: string; kind: 'saved'; game: Game; inconsistent?: true; guestPressure?: true };
function guestVisibleGame(saved: NonNullable<ReturnType<typeof inspectGuest>>) {
	// Totals in a mismatched snapshot do not outrank the successfully verified prefix.
	return saved.audit.status === 'mismatch' ? saved.rebuilt : saved.game;
}

export async function readGuest(): Promise<GuestSlot> {
	for (let attempt = 0; attempt < 2; attempt++) {
		let raw: string | null;
		try {
			raw = sessionStorage.getItem(key);
		} catch {
			return { kind: 'blocked', raw: null };
		}
		if (raw === null) return { kind: 'empty', raw };

		let result: GuestSlot;
		try {
			const state = await decodeGuestStorage(raw);
			const current = inspectGuest(state);
			if (current) {
				result = {
					kind: 'saved',
					game: guestVisibleGame(current),
					raw,
					...(current.audit.status === 'mismatch' ? { inconsistent: true } : {}),
					...(guestStorageNearLimit(raw) ? { guestPressure: true } : {}),
				};
			} else if (
				record(state) &&
				'format' in state &&
				(typeof state.format !== 'number' ||
					!Number.isInteger(state.format) ||
					state.format < 1 ||
					state.format > FORMAT)
			) {
				result = { kind: 'incompatible', raw };
			} else {
				result = { kind: 'invalid', raw };
			}
		} catch (error) {
			// An unreadable original is never deleted or replaced without explicit consent.
			result =
				error instanceof UnsupportedGuestEncoding
					? { kind: 'incompatible', raw }
					: { kind: 'invalid', raw };
		}
		try {
			if (sessionStorage.getItem(key) === raw) return result;
		} catch {
			return { kind: 'blocked', raw: null };
		}
	}
	return { kind: 'blocked', raw: null };
}

export async function startGuest(expected: string | null) {
	const slot = await readGuest();
	if (slot.kind === 'blocked') return 'blocked';
	if (slot.raw !== expected) return 'changed';
	try {
		const game = createGame(crypto.randomUUID(), crypto.randomUUID(), currentEconomyVersion);
		if (sessionStorage.getItem(key) !== expected) return 'changed';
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
	| { game: Game; guestPressure?: true }
	| { error: Failure | 'blocked' | 'quota' | 'expired' | 'network' | 'invalid' };
type GuestResult =
	Extract<ChangeResult, { error: string }> | { game: Game; effect: Effect; guestPressure?: true };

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

export async function playGuest(cmd: Command): Promise<ChangeResult> {
	const result = await applyGuest(cmd);
	return 'error' in result
		? result
		: { game: result.game, ...(result.guestPressure ? { guestPressure: true } : {}) };
}

async function applyGuest(
	cmd: Command,
	cursor?: GuestCursor,
	signal?: AbortSignal
): Promise<GuestResult> {
	const cached = cursor?.progress;
	// An unsuccessful step must not leave a reusable in-memory cursor.
	if (cursor) delete cursor.progress;
	try {
		if (signal?.aborted) return { error: 'changed' };
		if (!isCommand(cmd)) return { error: 'invalid' };
		const raw = sessionStorage.getItem(key);
		if (!raw || (cached && cached.raw !== raw)) return { error: 'changed' };
		const restored = cached
			? undefined
			: inspectGuest(await decodeGuestStorage(raw), cmd.commandId);
		if (signal?.aborted || sessionStorage.getItem(key) !== raw) return { error: 'changed' };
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
			return {
				game: saved.game,
				effect: previous.result,
				...(guestStorageNearLimit(raw) ? { guestPressure: true } : {}),
			};
		}
		const result = execute(saved.game, cmd);
		if ('error' in result) return result;
		const packed = pack(cmd, result.effect);
		const entries = [...saved.entries, packed];
		const next = await encodeGuestStorage(
			encodeGuest(result.game, entries),
			isPackedGuestStorage(raw)
		);
		// Compression yields: never replace a save that changed while this command was pending.
		if (signal?.aborted || sessionStorage.getItem(key) !== raw) return { error: 'changed' };
		sessionStorage.setItem(key, next);
		if (cursor && accepted) {
			accepted.set(cmd.commandId, { intent: { ...cmd }, result: result.effect });
			cursor.progress = { raw: next, game: result.game, entries, accepted };
		}
		return {
			game: result.game,
			effect: result.effect,
			...(guestStorageNearLimit(next) ? { guestPressure: true } : {}),
		};
	} catch (error) {
		return {
			error:
				error instanceof SyntaxError || error instanceof UnsupportedGuestEncoding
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
	{ receipt: AdvanceReceipt; guestPressure?: true } | Extract<ChangeResult, { error: string }>;

/** Keep a verified guest cursor only for this explicit execution, never across reload or retry. */
export function advanceSteps(mode: 'guest' | 'account', signal?: AbortSignal) {
	if (mode === 'account') return (cmd: AdvanceCommand) => playAccountAdvance(cmd, signal);
	const cursor: GuestCursor = {};
	return async (cmd: AdvanceCommand): Promise<AdvanceStepResult> => {
		const result = await applyGuest(cmd, cursor, signal);
		if ('error' in result) return result;
		if (result.effect.kind !== 'advance') return { error: 'inconsistent' };
		return {
			receipt: advanceReceipt(result.game, cmd, result.effect),
			...(result.guestPressure ? { guestPressure: true } : {}),
		};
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
		const saved = raw ? inspectGuest(await decodeGuestStorage(raw)) : null;
		if (signal.aborted) throw new DOMException('View cancelled', 'AbortError');
		if (!saved) throw new Error('View unavailable');
		const verified = guestVisibleGame(saved);
		if (sessionStorage.getItem(key) !== raw || version(verified) !== expected)
			throw new Error('changed');
		return project({ ...saved, game: verified });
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
