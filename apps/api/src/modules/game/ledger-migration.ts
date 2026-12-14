import { sql } from 'kysely';
import type { Migration } from 'kysely/migration';

export const ledgerMigration: Migration = {
	async up(db) {
		await sql`
create table retail_tycoon.ledger (
 owner_id uuid not null references retail_tycoon.game(owner_id) on delete cascade,
 game_id uuid not null,
 revision bigint not null check (revision between 2 and 9007199254740991),
 command_id uuid not null,
 day integer not null check (day between 1 and 365),
 outlet_id integer not null check (outlet_id > 0),
 kind text not null,
 intent jsonb not null check (jsonb_typeof(intent)='object'),
 result jsonb not null check (jsonb_typeof(result)='object'),
 primary key (owner_id,game_id,revision),
 unique (owner_id,game_id,command_id)
);
create index ledger_period on retail_tycoon.ledger(owner_id,game_id,outlet_id,day,revision);
grant select, insert on retail_tycoon.ledger to retail_runtime;

create function retail_tycoon.clear_previous_run() returns trigger
 language plpgsql security definer set search_path = pg_catalog as $$
begin
 delete from retail_tycoon.ledger where owner_id = old.owner_id and game_id = (old.state->>'id')::uuid;
 return new;
end;
$$;
revoke all on function retail_tycoon.clear_previous_run() from public;
create trigger replace_run after update of state on retail_tycoon.game
 for each row when ((old.state->>'id') is distinct from (new.state->>'id'))
 execute function retail_tycoon.clear_previous_run();
`.execute(db);
	},
};
