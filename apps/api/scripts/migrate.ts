import { loadDatabaseConfig } from '../src/platform/config/config.js';
import { createDatabase } from '../src/platform/database/database.js';
import { migrateDatabase } from '../src/platform/database/migrations.js';
import { PlatformLogger } from '../src/platform/observability/platform-logger.js';

const logger = new PlatformLogger();
try {
	const db = createDatabase(loadDatabaseConfig(process.env, 'retail_migrator'), logger);
	try {
		const count = await migrateDatabase(db);
		logger.log({ event: 'migrations_complete', count });
	} finally {
		await db.destroy();
	}
} catch {
	logger.operational('MIGRATION_FAILED');
	process.exitCode = 1;
}
