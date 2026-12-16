import {
	type AdvanceReceipt,
	failures,
	type Game,
	isAdvanceReceipt,
	matches,
	record,
	uuid,
} from '@retail-tycoon/game-core';

import { advanceSteps, type ChangeResult } from '@/features/game/session';

type Mode = 'guest' | 'account';
export type BulkLength = 7 | 30;
type Issue = Extract<ChangeResult, { error: string }>['error'];
type Phase = 'paused' | 'running' | 'complete' | 'halted';

export interface BulkPlan {
	mode: Mode;
	gameId: string;
	requested: BulkLength;
	startDay: number;
	startRevision: number;
	commandIds: string[];
	receipts: AdvanceReceipt[];
	phase: Phase;
	error?: Issue;
}

const storageKey = (mode: Mode) => 'retail.bulk.v1.' + mode;
const executing = new Set<string>();
const positive = (value: unknown): value is number =>
	typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const identifier = (value: unknown): value is string =>
	typeof value === 'string' && uuid.test(value);

export class BulkFailure extends Error {
	constructor(readonly code: Issue) {
		super(code);
	}
}

function reason(error: unknown): Issue {
	if (error instanceof BulkFailure) return error.code;
	return error instanceof DOMException && error.name === 'QuotaExceededError' ? 'quota' : 'blocked';
}

function validIssue(input: unknown): input is Issue {
	return [...failures, 'blocked', 'quota', 'expired', 'network', 'invalid'].some(
		(code) => input === code
	);
}

function parse(raw: string | null): BulkPlan | null {
	if (!raw) return null;
	try {
		const plan: unknown = JSON.parse(raw);
		if (
			!record(plan) ||
			(plan.mode !== 'guest' && plan.mode !== 'account') ||
			!identifier(plan.gameId) ||
			(plan.requested !== 7 && plan.requested !== 30) ||
			!positive(plan.startDay) ||
			!positive(plan.startRevision) ||
			!Array.isArray(plan.commandIds) ||
			plan.commandIds.length !== plan.requested ||
			!plan.commandIds.every(identifier) ||
			new Set(plan.commandIds).size !== plan.requested ||
			!Array.isArray(plan.receipts) ||
			plan.receipts.length > plan.requested ||
			(plan.error !== undefined && !validIssue(plan.error)) ||
			(plan.phase !== 'paused' &&
				plan.phase !== 'running' &&
				plan.phase !== 'complete' &&
				plan.phase !== 'halted')
		)
			return null;
		const parsed = plan as unknown as BulkPlan;
		if (
			!parsed.receipts.every(
				(receipt, index) =>
					isAdvanceReceipt(receipt) &&
					receipt.gameId === parsed.gameId &&
					receipt.commandId === parsed.commandIds[index] &&
					receipt.day === parsed.startDay + index &&
					receipt.committedRevision === parsed.startRevision + index + 1
			)
		)
			return null;
		return parsed;
	} catch {
		return null;
	}
}

function stored(mode: Mode) {
	try {
		return sessionStorage.getItem(storageKey(mode));
	} catch (error) {
		throw new BulkFailure(reason(error));
	}
}

function write(mode: Mode, old: string | null, plan: BulkPlan) {
	const next = JSON.stringify(plan);
	try {
		if (stored(mode) !== old) throw new BulkFailure('changed');
		sessionStorage.setItem(storageKey(mode), next);
	} catch (error) {
		throw new BulkFailure(reason(error));
	}
	return next;
}

function recover(plan: BulkPlan) {
	// Reloading never starts requests or assumes the last transport response arrived.
	return plan.phase === 'running' ? { ...plan, phase: 'paused' as const } : plan;
}

export function readBulk(mode: Mode, gameId: string): BulkPlan | null {
	const plan = parse(stored(mode));
	return plan?.mode === mode && plan.gameId === gameId ? recover(plan) : null;
}

export function createBulk(mode: Mode, game: Game, requested: BulkLength): BulkPlan {
	if (game.status !== 'active')
		throw new BulkFailure(game.status === 'bankrupt' ? 'bankrupt' : 'finished');
	const raw = stored(mode);
	const existing = parse(raw);
	if (
		executing.has(storageKey(mode)) ||
		(existing?.gameId === game.id && (existing.phase === 'paused' || existing.phase === 'running'))
	)
		throw new BulkFailure('changed');
	const plan: BulkPlan = {
		mode,
		gameId: game.id,
		requested,
		startDay: game.day,
		startRevision: game.revision,
		commandIds: Array.from({ length: requested }, () => crypto.randomUUID()),
		receipts: [],
		phase: 'paused',
	};
	write(mode, raw, plan);
	return plan;
}

export function discardBulk(mode: Mode, gameId: string) {
	if (executing.has(storageKey(mode))) throw new BulkFailure('changed');
	if (parse(stored(mode))?.gameId !== gameId) return;
	try {
		sessionStorage.removeItem(storageKey(mode));
	} catch (error) {
		throw new BulkFailure(reason(error));
	}
}

const retryable = (error: Issue) =>
	error === 'network' || error === 'quota' || error === 'blocked' || error === 'expired';

export async function runBulk(
	start: BulkPlan,
	onChange: (plan: BulkPlan) => void,
	signal?: AbortSignal
): Promise<BulkPlan> {
	const key = storageKey(start.mode);
	if (executing.has(key)) return start;
	executing.add(key);
	let plan = start;
	try {
		let raw = stored(plan.mode);
		const last = parse(raw);
		if (
			!last ||
			plan.phase !== 'paused' ||
			(last.phase !== 'paused' && last.phase !== 'running') ||
			last.mode !== plan.mode ||
			last.gameId !== plan.gameId ||
			last.startDay !== plan.startDay ||
			last.startRevision !== plan.startRevision ||
			!matches(last.commandIds, plan.commandIds) ||
			last.receipts.length > plan.receipts.length ||
			!matches(last.receipts, plan.receipts.slice(0, last.receipts.length))
		)
			throw new BulkFailure('changed');
		// A committed receipt may have reached the UI when writing its cursor failed. Retry from
		// the persisted prefix with the same UUID so the game returns the exact original day.
		plan = recover(last);
		const step = advanceSteps(plan.mode, signal);

		const persist = (next: BulkPlan) => {
			// Keep the most recent confirmed receipt visible even if the cursor write fails.
			plan = next;
			raw = write(plan.mode, raw, plan);
			onChange(plan);
		};
		const running: BulkPlan = { ...plan, phase: 'running' };
		delete running.error;
		persist(running);
		while (plan.receipts.length < plan.requested) {
			if (signal?.aborted) {
				persist({ ...plan, phase: 'paused' });
				break;
			}
			const index = plan.receipts.length;
			const commandId = plan.commandIds[index];
			if (!commandId || stored(plan.mode) !== raw) throw new BulkFailure('changed');
			const cmd = {
				gameId: plan.gameId,
				commandId,
				revision: plan.startRevision + index,
				day: plan.startDay + index,
				outletId: null,
				kind: 'advance' as const,
			};
			const result = await step(cmd);
			if ('error' in result) {
				const error = result.error;
				persist({ ...plan, phase: retryable(error) ? 'paused' : 'halted', error });
				break;
			}
			const { receipt } = result;
			const receipts = [...plan.receipts, receipt];
			const changed =
				receipt.currentRevision !== receipt.committedRevision ||
				(receipt.status === 'active' && receipt.currentDay !== receipt.day + 1);
			const terminal =
				receipt.status === 'complete'
					? 'finished'
					: receipt.status === 'bankrupt'
						? 'bankrupt'
						: undefined;
			const phase = changed
				? 'halted'
				: terminal || receipts.length === plan.requested
					? 'complete'
					: 'running';
			const error = changed ? 'changed' : terminal;
			persist({ ...plan, receipts, phase, ...(error ? { error } : {}) });
			if (phase !== 'running') break;
			// Give the browser a chance to paint and handle cancellation between commits.
			await new Promise<void>((resolve) => setTimeout(resolve, 0));
		}
	} catch (cause) {
		const error = reason(cause);
		plan = { ...plan, phase: retryable(error) ? 'paused' : 'halted', error };
		onChange(plan);
	} finally {
		executing.delete(key);
	}
	return plan;
}
