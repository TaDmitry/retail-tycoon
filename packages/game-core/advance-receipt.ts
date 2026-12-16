import type { Command } from './commands.ts';
import { operationRows } from './journal.ts';
import type { DayEffect } from './simulation.ts';
import type { Game } from './state.ts';
import { record, uuid } from './validation.ts';

export type AdvanceCommand = Extract<Command, { kind: 'advance' }>;

export interface AdvanceReceipt {
	gameId: string;
	commandId: string;
	committedRevision: number;
	day: number;
	currentRevision: number;
	currentDay: number;
	status: Game['status'];
	operations: number;
	revenueCents: number;
	profitCents: number;
	cashCents: number;
}

/** Identify the accepted day separately from the current position on retries. */
export function advanceReceipt(
	game: Game,
	command: AdvanceCommand,
	effect: DayEffect
): AdvanceReceipt {
	const { commandId, day, outletId } = command;
	const committedRevision = command.revision + 1;
	return {
		gameId: game.id,
		commandId,
		committedRevision,
		day,
		currentRevision: game.revision,
		currentDay: game.day,
		status: game.status,
		operations: operationRows({
			commandId,
			day,
			outletId,
			revision: committedRevision,
			kind: command.kind,
			intent: command,
			result: effect,
		}).length,
		revenueCents: effect.report.revenueCents,
		profitCents: effect.report.netCents ?? effect.report.grossCents,
		cashCents: effect.report.cashCents,
	};
}

const integer = (input: unknown): input is number =>
	typeof input === 'number' && Number.isSafeInteger(input);

export function isAdvanceReceipt(value: unknown): value is AdvanceReceipt {
	return (
		record(value) &&
		Object.keys(value).length === 11 &&
		typeof value.gameId === 'string' &&
		uuid.test(value.gameId) &&
		typeof value.commandId === 'string' &&
		uuid.test(value.commandId) &&
		integer(value.day) &&
		value.day > 0 &&
		integer(value.currentDay) &&
		value.currentDay >= value.day &&
		integer(value.committedRevision) &&
		value.committedRevision > 1 &&
		integer(value.currentRevision) &&
		value.currentRevision >= value.committedRevision &&
		(value.status === 'active' || value.status === 'complete' || value.status === 'bankrupt') &&
		integer(value.operations) &&
		value.operations >= 1 &&
		integer(value.revenueCents) &&
		value.revenueCents >= 0 &&
		integer(value.profitCents) &&
		integer(value.cashCents)
	);
}
