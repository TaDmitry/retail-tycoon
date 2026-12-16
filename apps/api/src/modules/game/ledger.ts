import { HttpException } from '@nestjs/common';
import {
	type AdaptationFilter,
	type AdaptationView,
	advanceReceipt,
	type AutomationFilter,
	type AutomationView,
	type Command,
	type Effect,
	type EventFilter,
	type EventView,
	execute,
	type Game,
	hydrate,
	isGame,
	isNatural,
	type JournalCommand,
	localAdaptation,
	localAutomation,
	localEvents,
	localSupplies,
	matches,
	reconcile,
	record,
	snapshot,
	type SupplyFilter,
	type SupplyView,
	uuid,
	version,
} from '@retail-tycoon/game-core';
import { sql } from 'kysely';

import type { Database } from '../../platform/database/database.js';
import { DatabaseUnavailableError, GameRejection } from '../../platform/errors/transport-error.js';

function hydrateAccount(state: unknown, reports: unknown) {
	const game = hydrate(state, reports, false) ?? hydrate(state, [], false);
	if (!game) throw new GameRejection('inconsistent');
	return game;
}

export async function readSaved(db: Database, owner: string) {
	const { rows } = await sql<{ state: unknown; reports: unknown }>`
 select state, (select coalesce(jsonb_agg(result->'report' order by revision),'[]'::jsonb)
 from retail_tycoon.ledger where owner_id=g.owner_id and game_id=(g.state->>'id')::uuid and kind='advance') as reports
 from retail_tycoon.game g where owner_id=${owner}`.execute(db);
	const row = rows[0];
	return row ? hydrateAccount(row.state, row.reports) : null;
}

export async function readJournal(db: Database, owner: string, gameId: string) {
	const { rows } = await sql<JournalCommand>`
		select command_id as "commandId", revision, day, outlet_id as "outletId", kind, intent, result
		from retail_tycoon.ledger where owner_id = ${owner} and game_id = ${gameId} order by revision
	`.execute(db);
	return rows;
}

// Read the snapshot and its verified history in the same repeatable-read transaction.
export async function readHistory(trx: Database, owner: string, expected: string) {
	const game = await readSaved(trx, owner);
	if (!game || version(game) !== expected) throw new HttpException('Saved game changed', 412);
	const { commands, audit } = reconcile(game, await readJournal(trx, owner, game.id));
	return { game, commands, audit };
}

async function readHistoryView<View>(
	db: Database,
	owner: string,
	expected: string,
	name: 'automation' | 'adaptation' | 'supplies' | 'events',
	project: (history: Awaited<ReturnType<typeof readHistory>>) => View
): Promise<View> {
	try {
		return await db
			.transaction()
			.setIsolationLevel('repeatable read')
			.setAccessMode('read only')
			.execute(async (trx) => project(await readHistory(trx, owner, expected)));
	} catch (cause) {
		if (cause instanceof HttpException) throw cause;
		throw new DatabaseUnavailableError('Cannot read ' + name, { cause });
	}
}

export function readAutomation(
	db: Database,
	owner: string,
	expected: string,
	filter: AutomationFilter
): Promise<AutomationView> {
	return readHistoryView(db, owner, expected, 'automation', ({ game, commands, audit }) =>
		localAutomation(game, commands, audit, filter)
	);
}

export function readAdaptation(
	db: Database,
	owner: string,
	expected: string,
	filter: AdaptationFilter
): Promise<AdaptationView> {
	return readHistoryView(db, owner, expected, 'adaptation', ({ game, commands, audit }) =>
		localAdaptation(game, commands, audit, filter)
	);
}

export function readSupplies(
	db: Database,
	owner: string,
	expected: string,
	filter: SupplyFilter
): Promise<SupplyView> {
	return readHistoryView(db, owner, expected, 'supplies', ({ game, commands, audit }) =>
		localSupplies(game, commands, audit, filter)
	);
}

export function readEvents(
	db: Database,
	owner: string,
	expected: string,
	filter: EventFilter
): Promise<EventView> {
	return readHistoryView(db, owner, expected, 'events', ({ game, commands, audit }) =>
		localEvents(game, commands, audit, filter)
	);
}

export function applyCommand(db: Database, owner: string, cmd: Command) {
	return applyProjectedCommand(db, owner, cmd, (game) => ({ game }));
}

export function advanceStep(
	db: Database,
	owner: string,
	cmd: Extract<Command, { kind: 'advance' }>
) {
	return applyProjectedCommand(
		db,
		owner,
		cmd,
		(game, effect) => {
			if (effect?.kind !== 'advance') throw new GameRejection('inconsistent');
			return { receipt: advanceReceipt(game, cmd, effect) };
		},
		true
	);
}

async function applyProjectedCommand<T>(
	db: Database,
	owner: string,
	cmd: Command,
	project: (game: Game, effect?: Effect) => T,
	verifyRepeat = false
): Promise<T> {
	try {
		return await db.transaction().execute(async (trx) => {
			const locked = await sql<{ state: unknown }>`
				select state from retail_tycoon.game where owner_id=${owner} for update
			`.execute(trx);
			const row = locked.rows[0];
			if (!row) throw new GameRejection('changed');
			const { state } = row;
			if (
				!record(state) ||
				typeof state.id !== 'string' ||
				!uuid.test(state.id) ||
				!isNatural(state.revision) ||
				!state.revision
			)
				throw new GameRejection('inconsistent');
			if (state.id !== cmd.gameId) throw new GameRejection('changed');
			const previous = await sql<{ intent: unknown }>`select intent from retail_tycoon.ledger
 where owner_id=${owner} and game_id=${state.id} and command_id=${cmd.commandId}`.execute(trx);
			const duplicate = previous.rows[0];
			if (duplicate) {
				if (!matches(duplicate.intent, cmd)) throw new GameRejection('reuse');
				if (!verifyRepeat) {
					const current = await readSaved(trx, owner);
					if (!current) throw new GameRejection('changed');
					return project(current);
				}
			} else if (state.revision !== cmd.revision) throw new GameRejection('changed');
			// Read the authority once in a fresh statement after acquiring the same game-row lock.
			// Use the same ordered advance reports as readSaved, including null for missing reports.
			const journal = await readJournal(trx, owner, state.id);
			const reports = journal.flatMap(({ kind, result }) =>
				kind === 'advance' ? [record(result) ? (result.report ?? null) : null] : []
			);
			const game = hydrateAccount(state, reports);
			const { audit, commands } = reconcile(game, journal);
			if (audit.status === 'mismatch' || !isGame(game)) throw new GameRejection('inconsistent');
			if (duplicate) {
				// The latest snapshot may be ahead. Return the original verified day, not its latest report.
				const committed = commands.find((entry) => entry.commandId === cmd.commandId);
				if (!committed) throw new GameRejection('inconsistent');
				return project(game, committed.result);
			}
			const outcome = execute(game, cmd);
			if ('error' in outcome) throw new GameRejection(outcome.error);
			const next = outcome.game;
			await sql`update retail_tycoon.game set state=${JSON.stringify(snapshot(next))}::jsonb where owner_id=${owner}`.execute(
				trx
			);
			await sql`insert into retail_tycoon.ledger(owner_id,game_id,revision,command_id,day,outlet_id,kind,intent,result)
 values(${owner},${game.id},${next.revision},${cmd.commandId},${game.day},${cmd.outletId},${cmd.kind},${JSON.stringify(cmd)}::jsonb,${JSON.stringify(outcome.effect)}::jsonb)`.execute(
				trx
			);
			return project(next, outcome.effect);
		});
	} catch (cause) {
		if (cause instanceof GameRejection) throw cause;
		throw new DatabaseUnavailableError('Cannot apply command', { cause });
	}
}
