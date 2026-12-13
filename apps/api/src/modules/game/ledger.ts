import { type Command, decodeGame, execute, matches } from '@retail-tycoon/game-core';
import { sql } from 'kysely';

import type { Database } from '../../platform/database/database.js';
import { DatabaseUnavailableError, GameRejection } from '../../platform/errors/transport-error.js';

export async function applyCommand(db: Database, owner: string, cmd: Command) {
	try {
		return await db.transaction().execute(async (trx) => {
			const locked = await sql<{
				state: unknown;
			}>`select state from retail_tycoon.game where owner_id=${owner} for update`.execute(trx);
			if (!locked.rows.length) throw new GameRejection('changed');
			const game = decodeGame(locked.rows[0]?.state);
			if (!game) throw new Error('Invalid saved game');
			if (game.id !== cmd.gameId) throw new GameRejection('changed');
			const previous = await sql<{ intent: unknown }>`select intent from retail_tycoon.ledger
 where owner_id=${owner} and game_id=${game.id} and command_id=${cmd.commandId}`.execute(trx);
			if (previous.rows[0]) {
				if (!matches(previous.rows[0].intent, cmd)) throw new GameRejection('reuse');
				return { game };
			}
			const outcome = execute(game, cmd);
			if ('error' in outcome) throw new GameRejection(outcome.error);
			const next = outcome.game;
			await sql`update retail_tycoon.game set state=${JSON.stringify(next)}::jsonb where owner_id=${owner}`.execute(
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
