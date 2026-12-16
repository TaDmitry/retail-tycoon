import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sql } from 'kysely';

import { createApplication } from '../src/bootstrap.js';
import { loadDatabaseConfig } from '../src/platform/config/config.js';
import { createDatabase } from '../src/platform/database/database.js';
import { migrateDatabase } from '../src/platform/database/migrations.js';
import { PlatformLogger } from '../src/platform/observability/platform-logger.js';
import { testAuth } from './auth-config.js';

await test('applies migrations idempotently, limits runtime privileges and reports database readiness', async (context) => {
	const logger = new PlatformLogger();
	const migration = createDatabase(loadDatabaseConfig(process.env, 'retail_migrator'), logger);
	context.after(() => migration.destroy());
	await migrateDatabase(migration);
	assert.equal(await migrateDatabase(migration), 0);
	const recorded = await migration.selectFrom('kysely_migration').select('name').execute();
	assert(recorded.some((row) => row.name === '001_owned_schema'));
	assert(recorded.some((row) => row.name === '002_auth'));

	assert(recorded.some((row) => row.name === '003_game'));
	const runtime = createDatabase(loadDatabaseConfig(process.env, 'retail_runtime'), logger);
	assert(recorded.some((row) => row.name === '004_ledger'));
	assert(recorded.some((row) => row.name === '005_finance'));
	assert(recorded.some((row) => row.name === '006_progression'));
	assert(recorded.some((row) => row.name === '007_campaign'));
	const owner = await sql`
		select has_schema_privilege('retail_tycoon', 'CREATE') as ddl,
			has_table_privilege('retail_tycoon.ledger', 'UPDATE') as edit,
			has_table_privilege('kysely_migration', 'INSERT') as metadata_write
	`.execute(migration);
	assert.deepEqual(owner.rows[0], { ddl: true, edit: true, metadata_write: true });
	const rights = await sql`select has_table_privilege('retail_tycoon.ledger','SELECT') as read,
has_table_privilege('retail_tycoon.ledger','INSERT') as append,
has_table_privilege('retail_tycoon.ledger','UPDATE') as edit,
has_table_privilege('retail_tycoon.ledger','DELETE') as remove,
has_table_privilege('retail_tycoon.ledger','TRUNCATE') as truncate`.execute(runtime);
	assert.deepEqual(rights.rows[0], {
		read: true,
		append: true,
		edit: false,
		remove: false,
		truncate: false,
	});
	const grants =
		await sql`select has_table_privilege('retail_tycoon.game','DELETE') as remove,has_column_privilege('retail_tycoon.game','owner_id','UPDATE') as transfer`.execute(
			runtime
		);
	assert.deepEqual(grants.rows[0], { remove: false, transfer: false });
	const app = await createApplication(runtime, testAuth, logger);
	context.after(() => app.close());
	const permission = await sql<{ usage: boolean; create: boolean; metadata_write: boolean }>`
		select has_schema_privilege('retail_tycoon', 'USAGE') as usage,
			has_schema_privilege('retail_tycoon', 'CREATE') as create,
			has_table_privilege('kysely_migration', 'INSERT') as metadata_write
	`.execute(runtime);
	assert.deepEqual(permission.rows[0], { usage: true, create: false, metadata_write: false });

	await app.listen(0, '127.0.0.1');
	const response = await fetch((await app.getUrl()) + '/health/ready');
	assert.equal(response.status, 200);
	assert.deepEqual(await response.json(), { status: 'ok' });
});
