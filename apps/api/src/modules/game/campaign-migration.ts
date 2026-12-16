import { sql } from 'kysely';
import type { Migration } from 'kysely/migration';

export const campaignMigration: Migration = {
	async up(db) {
		await sql`
alter table retail_tycoon.ledger drop constraint ledger_day_check;
alter table retail_tycoon.ledger add constraint ledger_day_check
 check (day between 1 and 2147483000);
alter table retail_tycoon.ledger drop constraint ledger_operation_scope;
alter table retail_tycoon.ledger add constraint ledger_operation_scope check (
 (kind in ('withdraw', 'continue-free-play') and outlet_id is null) or kind = 'advance'
 or (kind not in ('withdraw', 'continue-free-play', 'advance') and outlet_id is not null)
);
`.execute(db);
	},
};
