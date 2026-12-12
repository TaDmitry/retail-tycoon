import { timingSafeEqual } from 'node:crypto';

import {
	BadRequestException,
	ForbiddenException,
	HttpException,
	Inject,
	Injectable,
	UnauthorizedException,
} from '@nestjs/common';
import { sql } from 'kysely';
import { z } from 'zod';

import { DATABASE, type Database } from '../../platform/database/database.js';
import { DatabaseUnavailableError } from '../../platform/errors/transport-error.js';
import { AUTH_CONFIG, type AuthConfig, sessionCookieName } from './auth-config.js';
import { allowAuthAttempt } from './auth-rate-limit.js';
import { createCredentialAuth, NATIVE_PATH } from './better-auth.js';

const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());
const credentialResult = z.object({
	user: z.object({ email: z.string(), emailVerified: z.boolean() }),
});

@Injectable()
export class AuthService {
	private readonly auth: ReturnType<typeof createCredentialAuth>;
	private readonly cookieName: string;

	constructor(
		@Inject(DATABASE) private readonly db: Database,
		@Inject(AUTH_CONFIG) private readonly config: AuthConfig
	) {
		this.auth = createCredentialAuth(db, config);
		this.cookieName = sessionCookieName(config.secure);
	}

	assertBridge(secret: string | undefined) {
		if (
			!secret ||
			!/^[a-f0-9]{64}$/u.test(secret) ||
			!timingSafeEqual(Buffer.from(secret), Buffer.from(this.config.bffSecret))
		) {
			throw new ForbiddenException();
		}
	}

	assertMutation(origin: string | undefined, contentType: string | undefined) {
		if (origin !== this.config.origin) throw new ForbiddenException();
		if (contentType?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
			throw new HttpException('Unsupported media type', 415);
		}
	}

	private sessionHeaders(raw: string | undefined) {
		const headers = new Headers();
		const values =
			raw
				?.split(';')
				.map((part) => part.trim())
				.filter((part) => part.startsWith(this.cookieName + '=')) ?? [];
		const [value] = values;
		if (
			values.length === 1 &&
			value &&
			/^[a-zA-Z0-9._%+-]+$/u.test(value.slice(this.cookieName.length + 1))
		) {
			headers.set('cookie', value);
		}
		return headers;
	}

	clearCookie() {
		return (
			this.cookieName +
			'=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax' +
			(this.config.secure ? '; Secure' : '')
		);
	}

	private async readSession(raw: string | undefined) {
		const headers = this.sessionHeaders(raw);
		if (!headers.has('cookie')) return null;
		try {
			return await this.auth.api.getSession({ headers });
		} catch (cause) {
			throw new DatabaseUnavailableError('Session lookup failed', { cause });
		}
	}

	async viewer(raw: string | undefined) {
		const current = await this.readSession(raw);
		return current
			? { email: current.user.email, emailVerified: current.user.emailVerified }
			: null;
	}

	async requireOwner(raw: string | undefined) {
		const current = await this.readSession(raw);
		if (!current) throw new UnauthorizedException();
		return {
			id: current.user.id,
			email: current.user.email,
			emailVerified: current.user.emailVerified,
		};
	}

	async logout(raw: string | undefined) {
		const current = await this.readSession(raw);
		if (current) {
			try {
				await sql`delete from auth.session where id = ${current.session.id} and token = ${current.session.token}`.execute(
					this.db
				);
			} catch (cause) {
				throw new DatabaseUnavailableError('Session revocation failed', { cause });
			}
		}
	}

	async credentials(operation: 'register' | 'login', body: unknown) {
		const parsed = z
			.strictObject({
				email: emailSchema,
				password: z
					.string()
					.min(operation === 'register' ? 15 : 1)
					.max(128),
			})
			.safeParse(body);
		if (!parsed.success) throw new BadRequestException();
		const { email, password } = parsed.data;

		try {
			if (!(await allowAuthAttempt(this.db, this.config.secret, operation, email))) {
				throw new HttpException('Too many requests', 429);
			}

			const send = async (auth: typeof this.auth) => {
				const path = operation === 'register' ? 'sign-up/email' : 'sign-in/email';
				const response = await auth.handler(
					new Request(this.config.origin + NATIVE_PATH + '/' + path, {
						method: 'POST',
						headers: { 'Content-Type': 'application/json', 'Origin': this.config.origin },
						body: JSON.stringify(
							operation === 'register' ? { email, password, name: '' } : { email, password }
						),
					})
				);
				if (operation === 'login' && response.status === 401) throw new UnauthorizedException();
				if (!response.ok) throw new DatabaseUnavailableError('Credential operation failed');
				const { user } = credentialResult.parse(await response.json());
				const cookies = response.headers
					.getSetCookie()
					.filter((cookie) => cookie.startsWith(this.cookieName + '='));
				const [cookie] = cookies;
				if (cookies.length !== 1 || !cookie)
					throw new DatabaseUnavailableError('Session cookie missing');
				return { user, cookie };
			};

			if (operation === 'login') return await send(this.auth);

			return await this.db.transaction().execute(async (transaction) => {
				await sql`select pg_advisory_xact_lock(hashtextextended(${'retail-auth:' + email}, 0))`.execute(
					transaction
				);
				const existing = await sql`select 1 from auth."user" where email = ${email}`.execute(
					transaction
				);
				if (existing.rows.length > 0) throw new HttpException('Registration failed', 409);
				return send(createCredentialAuth(transaction, this.config));
			});
		} catch (cause) {
			if (cause instanceof HttpException || cause instanceof DatabaseUnavailableError) throw cause;
			throw new DatabaseUnavailableError('Credential operation failed', { cause });
		}
	}
}
