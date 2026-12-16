import { sql } from 'kysely';
import { type Migration, Migrator } from 'kysely/migration';

import { authMigration } from '../../modules/auth/auth-migration.js';
import { campaignMigration } from '../../modules/game/campaign-migration.js';
import { financeMigration } from '../../modules/game/finance-migration.js';
import { gameMigration } from '../../modules/game/game-migration.js';
import { ledgerMigration } from '../../modules/game/ledger-migration.js';
import type { Database } from './database.js';

const migrations: Record<string, Migration> = {
	'001_owned_schema': {
		async up(db) {
			await db.schema.createSchema('retail_tycoon').execute();
			await sql`grant usage on schema retail_tycoon to retail_runtime`.execute(db);
		},
	},
	'002_auth': authMigration,
	'003_game': gameMigration,
	'004_ledger': ledgerMigration,
	'005_finance': financeMigration,
	'006_progression': {
		async up(db) {
			await sql`
alter table retail_tycoon.ledger drop constraint ledger_operation_scope;
alter table retail_tycoon.ledger add constraint ledger_operation_scope check (
 (kind = 'withdraw' and outlet_id is null) or kind = 'advance'
 or (kind not in ('withdraw', 'advance') and outlet_id is not null)
);
`.execute(db);
		},
	},
	'007_campaign': campaignMigration,
};

export async function migrateDatabase(db: Database): Promise<number> {
	const migrator = new Migrator({
		db,
		provider: { getMigrations: () => Promise.resolve(migrations) },
	});
	const result = await migrator.migrateToLatest();
	if (result.error !== undefined) throw new Error('Migration failed', { cause: result.error });
	return result.results?.length ?? 0;
}
