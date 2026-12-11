import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool } from 'pg';

import type { DatabaseConfig } from '../config/config.js';
import { DatabaseUnavailableError } from '../errors/transport-error.js';
import type { PlatformLogger } from '../observability/platform-logger.js';

export const DATABASE = Symbol('DATABASE');
export type Database = Kysely<{ kysely_migration: { name: string; timestamp: string } }>;

export function createDatabase(config: DatabaseConfig, logger: PlatformLogger): Database {
	const pool = new Pool({
		connectionString: config.url,
		max: 4,
		connectionTimeoutMillis: config.timeoutMs,
		query_timeout: config.timeoutMs,
		statement_timeout: config.timeoutMs,
		idleTimeoutMillis: 10000,
		application_name: 'retail-tycoon-api',
	});
	pool.on('error', () => {
		logger.operational('POSTGRES_POOL_FAILURE');
	});
	return new Kysely({ dialect: new PostgresDialect({ pool }) });
}

export async function checkDatabase(db: Database): Promise<void> {
	try {
		await sql`select 1`.execute(db);
	} catch (cause) {
		throw new DatabaseUnavailableError('PostgreSQL unavailable', { cause });
	}
}
