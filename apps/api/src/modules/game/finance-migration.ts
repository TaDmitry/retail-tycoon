import { sql } from 'kysely';
import type { Migration } from 'kysely/migration';

export const financeMigration: Migration = {
	async up(db) {
		await sql`
alter table retail_tycoon.ledger alter column outlet_id drop not null;
alter table retail_tycoon.ledger add constraint ledger_operation_scope
 check ((kind = 'withdraw' and outlet_id is null) or (kind <> 'withdraw' and outlet_id is not null));
`.execute(db);
	},
};
