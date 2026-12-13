import { randomUUID } from 'node:crypto';

import {
	BadRequestException,
	Body,
	Controller,
	Get,
	HttpException,
	Inject,
	Post,
	Req,
} from '@nestjs/common';
import { createGame, decodeGame, isCommand } from '@retail-tycoon/game-core';
import type { Request } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';

import { DATABASE, type Database } from '../../platform/database/database.js';
import { DatabaseUnavailableError } from '../../platform/errors/transport-error.js';
import { AuthService } from '../auth/auth.service.js';
import { applyCommand } from './ledger.js';

const command = z.union([
	z.strictObject({ kind: z.literal('start') }),
	z.strictObject({ kind: z.literal('replace'), saveVersion: z.string().min(1).max(64) }),
]);

@Controller('api/v1/game')
export class GameController {
	constructor(
		private readonly auth: AuthService,
		@Inject(DATABASE) private readonly db: Database
	) {}
	private async owner(request: Request) {
		this.auth.assertBridge(request.get('x-auth-bridge'));
		if (request.method === 'POST')
			this.auth.assertMutation(request.get('origin'), request.get('content-type'));
		return this.auth.requireOwner(request.headers.cookie);
	}

	@Get()
	async load(@Req() request: Request) {
		const { id } = await this.owner(request);
		try {
			const { rows } = await sql<{
				state: unknown;
			}>`select state from retail_tycoon.game where owner_id=${id}`.execute(this.db);
			const game = decodeGame(rows[0]?.state);
			if (!rows.length) return { game: null };
			if (!game) throw new Error('Invalid saved game');
			return { game };
		} catch (cause) {
			throw new DatabaseUnavailableError('Cannot load game', { cause });
		}
	}

	@Post()
	async save(@Req() request: Request, @Body() body: unknown) {
		const { id } = await this.owner(request);
		if (isCommand(body)) return applyCommand(this.db, id, body);
		const result = command.safeParse(body);
		if (!result.success) throw new BadRequestException();
		const action = result.data;
		const game = createGame(randomUUID(), randomUUID());
		const json = JSON.stringify(game);
		const query =
			action.kind === 'start'
				? sql`insert into retail_tycoon.game(owner_id,state) values (${id},${json}::jsonb) on conflict(owner_id) do nothing returning owner_id`
				: sql`update retail_tycoon.game set state=${json}::jsonb where owner_id=${id}
and (state->>'id') || ':' || (state->>'revision') = ${action.saveVersion} returning owner_id`;
		const { rows } = await query.execute(this.db).catch((cause: unknown) => {
			throw new DatabaseUnavailableError('Cannot save game', { cause });
		});
		if (!rows.length) throw new HttpException('Saved game changed', 412);
		return { game };
	}
}
