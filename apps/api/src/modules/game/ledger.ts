import { HttpException } from '@nestjs/common';
import {
	type AdaptationFilter,
	type AdaptationView,
	type AutomationFilter,
	type AutomationView,
	type Command,
	execute,
	hydrate,
	isGame,
	type JournalCommand,
	localAdaptation,
	localAutomation,
	matches,
	reconcile,
	snapshot,
	version,
} from '@retail-tycoon/game-core';
import { sql } from 'kysely';

import type { Database } from '../../platform/database/database.js';
import { DatabaseUnavailableError, GameRejection } from '../../platform/errors/transport-error.js';

export async function readSaved(db: Database, owner: string) {
	const { rows } = await sql<{ state: unknown; reports: unknown }>`
 select state, (select coalesce(jsonb_agg(result->'report' order by revision),'[]'::jsonb)
 from retail_tycoon.ledger where owner_id=g.owner_id and game_id=(g.state->>'id')::uuid and kind='advance') as reports
 from retail_tycoon.game g where owner_id=${owner}`.execute(db);
	const row = rows[0];
	if (!row) return null;
	const game = hydrate(row.state, row.reports, false) ?? hydrate(row.state, [], false);
	if (!game) throw new GameRejection('inconsistent');
	return game;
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
	name: 'automation' | 'adaptation',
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

export async function applyCommand(db: Database, owner: string, cmd: Command) {
	try {
		return await db.transaction().execute(async (trx) => {
			// Read reports in a fresh statement after waiting for any competing writer.
			const locked =
				await sql`select owner_id from retail_tycoon.game where owner_id=${owner} for update`.execute(
					trx
				);
			if (!locked.rows.length) throw new GameRejection('changed');
			const game = await readSaved(trx, owner);
			if (game?.id !== cmd.gameId) throw new GameRejection('changed');
			const previous = await sql<{ intent: unknown }>`select intent from retail_tycoon.ledger
 where owner_id=${owner} and game_id=${game.id} and command_id=${cmd.commandId}`.execute(trx);
			if (previous.rows[0]) {
				if (!matches(previous.rows[0].intent, cmd)) throw new GameRejection('reuse');
				return { game };
			}
			if (game.revision !== cmd.revision) throw new GameRejection('changed');
			// Application writers for this run follow the game-row lock. Its journal is stable until commit.
			const { audit } = reconcile(game, await readJournal(trx, owner, game.id));
			if (audit.status === 'mismatch' || !isGame(game)) throw new GameRejection('inconsistent');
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
			return { game: next };
		});
	} catch (cause) {
		if (cause instanceof GameRejection) throw cause;
		throw new DatabaseUnavailableError('Cannot apply command', { cause });
	}
}
