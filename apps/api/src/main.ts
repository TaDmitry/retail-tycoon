import { createApplication } from './bootstrap.js';
import { loadConfig } from './platform/config/config.js';
import { createDatabase } from './platform/database/database.js';
import { PlatformLogger } from './platform/observability/platform-logger.js';

const logger = new PlatformLogger();
try {
	const config = loadConfig(process.env);
	const db = createDatabase(config.database, logger);
	try {
		const app = await createApplication(db, logger);
		await app.listen(config.port, '127.0.0.1');
	} catch (cause) {
		await db.destroy();
		throw cause;
	}
} catch {
	logger.operational('API_STARTUP_FAILED');
	process.exitCode = 1;
}
