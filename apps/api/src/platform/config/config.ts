const LOCAL_DATABASE = '/retail_tycoon';
const LOCAL_DATABASE_PORT = '55432';

export interface DatabaseConfig {
	url: string;
	timeoutMs: number;
}

export interface ApiConfig {
	port: number;
	database: DatabaseConfig;
}

export function loadDatabaseConfig(
	env: NodeJS.ProcessEnv,
	role: 'retail_runtime' | 'retail_migrator'
): DatabaseConfig {
	const key = role === 'retail_migrator' ? 'MIGRATION_DATABASE_URL' : 'DATABASE_URL';
	const url = URL.parse(env[key] ?? '');
	if (
		url?.protocol !== 'postgresql:' ||
		url.hostname !== '127.0.0.1' ||
		url.port !== LOCAL_DATABASE_PORT ||
		url.pathname !== LOCAL_DATABASE ||
		url.username !== role ||
		!url.password ||
		url.search ||
		url.hash
	) {
		throw new Error(key + ' must target the local Retail Tycoon database and role');
	}
	return { url: url.href, timeoutMs: 2000 };
}

export function loadConfig(env: NodeJS.ProcessEnv): ApiConfig {
	const input = env.API_PORT ?? '4100';
	const port = Number(input);
	if (!/^\d{1,5}$/u.test(input) || port < 1 || port > 65_535) {
		throw new Error('API_PORT must be an integer from 1 to 65535');
	}
	return { port, database: loadDatabaseConfig(env, 'retail_runtime') };
}
