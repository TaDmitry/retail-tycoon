import { randomUUID } from 'node:crypto';

import {
	BadRequestException,
	Body,
	Controller,
	Get,
	HttpException,
	Inject,
	Post,
	Query,
	Req,
} from '@nestjs/common';
import {
	createGame,
	currentEconomyVersion,
	isCommand,
	maxGameDay,
	operationTypes,
	snapshot,
} from '@retail-tycoon/game-core';
import type { Request } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';

import { DATABASE, type Database } from '../../platform/database/database.js';
import { DatabaseUnavailableError } from '../../platform/errors/transport-error.js';
import { AuthService } from '../auth/auth.service.js';
import { readFinance } from './finance.js';
import {
	advanceStep,
	applyCommand,
	readAdaptation,
	readAutomation,
	readEvents,
	readSaved,
	readSupplies,
} from './ledger.js';

const command = z.union([
	z.strictObject({ kind: z.literal('start') }),
	z.strictObject({ kind: z.literal('replace'), saveVersion: z.string().min(1).max(64) }),
]);

const purchaseHistoryQuery = z.strictObject({
	version: z.string().min(1).max(64),
	scope: z.union([z.literal('all'), z.coerce.number().int().min(1).max(2147483647)]),
	result: z.enum(['all', 'purchased', 'skipped']),
	page: z.coerce.number().int().min(1).max(1000000),
});

const outletQuery = z
	.string()
	.regex(/^[1-9][0-9]{0,9}$/u)
	.transform(Number)
	.refine((outletId) => outletId <= 2147483647);
const pageQuery = z
	.string()
	.regex(/^[1-9][0-9]{0,6}$/u)
	.transform(Number)
	.refine((page) => page <= 1000000);

const adaptationQuery = z.strictObject({
	version: z.string().min(1).max(64),
	outletId: outletQuery,
	productId: z.string().regex(/^[a-z0-9-]{1,40}$/u),
	page: pageQuery,
});

const eventsQuery = z.strictObject({
	version: z.string().min(1).max(64),
	scope: z.union([z.literal('all'), outletQuery]),
	page: pageQuery,
});

const financeQuery = z
	.strictObject({
		version: z.string().min(1).max(64),
		from: z.coerce.number().int().min(1).max(maxGameDay),
		to: z.coerce.number().int().min(1).max(maxGameDay),
		scope: z.union([z.enum(['all', 'business']), z.coerce.number().int().min(1).max(2147483647)]),
		type: z.enum(['all', ...operationTypes]),
		query: z.string().max(100),
		order: z.enum(['newest', 'oldest']),
		page: z.coerce.number().int().min(1).max(1000000),
	})
	.refine((filter) => filter.from <= filter.to);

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
			return { game: await readSaved(this.db, id) };
		} catch (cause) {
			if (cause instanceof HttpException) throw cause;
			throw new DatabaseUnavailableError('Cannot load game', { cause });
		}
	}

	@Get('finance')
	async finances(@Req() request: Request, @Query() input: unknown) {
		const { id } = await this.owner(request);
		const filter = financeQuery.safeParse(input);
		if (!filter.success) throw new BadRequestException();
		return readFinance(this.db, id, filter.data.version, filter.data);
	}

	@Get('automation')
	async automation(@Req() request: Request, @Query() input: unknown) {
		const { id } = await this.owner(request);
		const filter = purchaseHistoryQuery.safeParse(input);
		if (!filter.success) throw new BadRequestException();
		return readAutomation(this.db, id, filter.data.version, filter.data);
	}

	@Get('adaptation')
	async adaptation(@Req() request: Request, @Query() input: unknown) {
		const { id } = await this.owner(request);
		const parsed = adaptationQuery.safeParse(input);
		if (!parsed.success) throw new BadRequestException();
		const { version, ...filter } = parsed.data;
		return readAdaptation(this.db, id, version, filter);
	}

	@Get('supplies')
	async supplies(@Req() request: Request, @Query() input: unknown) {
		const { id } = await this.owner(request);
		const parsed = purchaseHistoryQuery.safeParse(input);
		if (!parsed.success) throw new BadRequestException();
		const { version, ...filter } = parsed.data;
		return readSupplies(this.db, id, version, filter);
	}

	@Get('events')
	async events(@Req() request: Request, @Query() input: unknown) {
		const { id } = await this.owner(request);
		const parsed = eventsQuery.safeParse(input);
		if (!parsed.success) throw new BadRequestException();
		const { version, ...filter } = parsed.data;
		return readEvents(this.db, id, version, filter);
	}

	@Post('advance-step')
	async advance(@Req() request: Request, @Body() body: unknown) {
		const { id } = await this.owner(request);
		if (!isCommand(body) || body.kind !== 'advance') throw new BadRequestException();
		return advanceStep(this.db, id, body);
	}

	@Post()
	async save(@Req() request: Request, @Body() body: unknown) {
		const { id } = await this.owner(request);
		if (isCommand(body)) return applyCommand(this.db, id, body);
		const result = command.safeParse(body);
		if (!result.success) throw new BadRequestException();
		const action = result.data;
		const game = createGame(randomUUID(), randomUUID(), currentEconomyVersion);
		const json = JSON.stringify(snapshot(game));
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
