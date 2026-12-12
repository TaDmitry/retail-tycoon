import { sql } from 'kysely';
import type { Migration } from 'kysely/migration';

export const gameMigration: Migration = {
	async up(db) {
		await sql`
create table retail_tycoon.game (
 owner_id uuid primary key references auth."user"(id) on delete cascade,
 state jsonb not null check (jsonb_typeof(state)='object' and state ?& array['id','revision','format']
 and jsonb_typeof(state->'id')='string' and jsonb_typeof(state->'revision')='number'
 and (state->>'revision')::bigint > 0)
);
grant select, insert, update(state) on retail_tycoon.game to retail_runtime;
`.execute(db);
	},
};
