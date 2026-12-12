import { createHmac } from 'node:crypto';

import { sql } from 'kysely';

import type { Database } from '../../platform/database/database.js';

type CredentialOperation = 'register' | 'login';

export async function allowAuthAttempt(
	db: Database,
	secret: string,
	operation: CredentialOperation,
	email: string,
	now = Date.now()
) {
	const emailKey = createHmac('sha256', secret).update('auth-attempt:').update(email).digest('hex');
	const increment = async (bucket: string, windowSeconds: number, limit: number) => {
		const end = new Date((Math.floor(now / (windowSeconds * 1000)) + 1) * windowSeconds * 1000);
		const result = await sql`
			insert into auth.attempt (bucket, expires_at, count) values (${bucket}, ${end}, 1)
			on conflict (bucket, expires_at) do update set count = auth.attempt.count + 1
			where auth.attempt.count < ${limit}
			returning count
		`.execute(db);
		return result.rows.length > 0;
	};

	if (!(await increment(operation, 60, operation === 'register' ? 20 : 30))) return false;
	await sql`delete from auth.attempt where expires_at < ${new Date(now)}`.execute(db);
	return increment(operation + ':' + emailKey, 900, operation === 'register' ? 5 : 8);
}
