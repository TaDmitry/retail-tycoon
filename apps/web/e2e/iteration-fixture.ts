import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseEnv } from 'node:util';

import type { Page } from '@playwright/test';
import {
	createGame,
	decodeGuest,
	encodeGuest,
	type Entry,
	execute,
	type Game,
	type JournalCommand,
	pack,
	snapshot,
	version,
} from '@retail-tycoon/game-core';

const seed = '00000000-0000-4000-8000-000000000001';
const api = '/api/v1/game';
const key = 'retail.guest';
let fixtureEmail: string | undefined;

async function setAccountFixture(game: Game, history: JournalCommand[]) {
	const url = new URL(
		parseEnv(readFileSync(new URL('../../../infra/.env.local', import.meta.url), 'utf8'))
			.DATABASE_URL ?? ''
	);
	if (
		url.hostname !== '127.0.0.1' ||
		url.username !== 'retail_runtime' ||
		url.pathname !== '/retail_tycoon'
	)
		throw Error('Campaign fixtures require isolated local test database');
	const { Client } = createRequire(new URL('../../api/package.json', import.meta.url))('pg') as {
		Client: new (options: { connectionString: string }) => {
			connect(): Promise<void>;
			end(): Promise<void>;
			query(
				text: string,
				values?: unknown[]
			): Promise<{ rows: { owner_id: string }[]; rowCount: number }>;
		};
	};
	const db = new Client({ connectionString: url.href });
	await db.connect();
	try {
		await db.query('begin');
		const updated = await db.query(
			"update retail_tycoon.game set state=$1::jsonb where state->>'id'=$2 and state->>'revision'='1' returning owner_id",
			[JSON.stringify(snapshot(game)), game.id]
		);
		const owner = updated.rows[0]?.owner_id;
		if (!owner) throw Error('Fresh fixture missing');
		if (history.length)
			await db.query(
				`insert into retail_tycoon.ledger(owner_id,game_id,revision,command_id,day,outlet_id,kind,intent,result)
			 select $1,$2,revision,"commandId",day,"outletId",kind,intent,result from jsonb_to_recordset($3::jsonb)
			 as rows(revision bigint,"commandId" uuid,day integer,"outletId" integer,kind text,intent jsonb,result jsonb)`,
				[owner, game.id, JSON.stringify(history)]
			);
		await db.query('commit');
	} finally {
		await db.end();
	}
}

export async function iterationFixture(
	page: Page,
	mode: 'guest' | 'account',
	baseURL: string | undefined,
	day = 1,
	options: { economyVersion?: Game['economyVersion']; seed?: string } = {}
) {
	if (!baseURL) throw Error('Missing base URL');
	let id: string = randomUUID();
	if (mode === 'account') {
		const email = fixtureEmail ?? randomUUID() + '@example.test';
		const headers = { origin: baseURL };
		const login = await page.request.post(fixtureEmail ? '/api/auth/login' : '/api/auth/register', {
			headers,
			data: { email, password: 'isolated-test-fixture-password' },
		});
		assert.equal(login.status(), 201);
		fixtureEmail = email;
		const response = await page.request.get(api);
		assert.equal(response.status(), 200);
		const previous = ((await response.json()) as { game: Game | null }).game;
		const newGame = await page.request.post(api, {
			headers,
			data: previous ? { kind: 'replace', saveVersion: version(previous) } : { kind: 'start' },
		});
		assert.equal(newGame.status(), 201);
		id = ((await newGame.json()) as { game: Game }).game.id;
	}
	let game = createGame(id, options.seed ?? seed, options.economyVersion ?? 2);
	const entries: Entry[] = [];
	const history: JournalCommand[] = [];
	while (game.day < day) {
		const cmd = {
			gameId: game.id,
			revision: game.revision,
			commandId: randomUUID(),
			outletId: null,
			kind: 'advance',
			day: game.day,
		} as const;
		const result = execute(game, cmd);
		if ('error' in result) throw Error(result.error);
		game = result.game;
		entries.push(pack(cmd, result.effect));
		history.push({
			commandId: cmd.commandId,
			revision: game.revision,
			outletId: null,
			day: cmd.day,
			kind: cmd.kind,
			intent: cmd,
			result: result.effect,
		});
	}
	if (mode === 'guest') {
		await page.addInitScript(
			({ key, raw }) => {
				if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, raw);
			},
			{ key, raw: encodeGuest(game, entries) }
		);
	} else await setAccountFixture(game, history);
	await page.goto('/en?game=' + mode);
	const read = async () => {
		if (mode === 'account') {
			const response = await page.request.get(api);
			assert.equal(response.status(), 200);
			return ((await response.json()) as { game: Game }).game;
		}
		const raw = await page.evaluate((key) => sessionStorage.getItem(key), key);
		const saved = decodeGuest(JSON.parse(raw ?? 'null'));
		if (!saved) throw Error('Expected valid guest save');
		return saved.game;
	};
	return { game, read };
}
