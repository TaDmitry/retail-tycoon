import { sql } from 'kysely';
import type { Migration } from 'kysely/migration';

export const authMigration: Migration = {
	async up(db) {
		await sql`
			create schema auth;
			create table auth."user" (
				id uuid primary key default gen_random_uuid(),
				name text not null,
				email text not null unique check (email = lower(btrim(email))),
				"emailVerified" boolean not null default false,
				image text,
				"createdAt" timestamptz not null,
				"updatedAt" timestamptz not null
			);
			create table auth.account (
				id uuid primary key default gen_random_uuid(),
				"accountId" text not null,
				"providerId" text not null,
				"userId" uuid not null references auth."user"(id) on delete cascade,
				"accessToken" text,
				"refreshToken" text,
				"idToken" text,
				"accessTokenExpiresAt" timestamptz,
				"refreshTokenExpiresAt" timestamptz,
				scope text,
				password text,
				"createdAt" timestamptz not null,
				"updatedAt" timestamptz not null,
				unique ("providerId", "accountId")
			);
			create index on auth.account ("userId");
			create table auth.session (
				id uuid primary key default gen_random_uuid(),
				token text not null unique,
				"userId" uuid not null references auth."user"(id) on delete cascade,
				"expiresAt" timestamptz not null,
				"createdAt" timestamptz not null,
				"updatedAt" timestamptz not null,
				"ipAddress" text,
				"userAgent" text
			);
			create index on auth.session ("userId");
			create index on auth.session ("expiresAt");
			create table auth.verification (
				id uuid primary key default gen_random_uuid(),
				identifier text not null,
				value text not null,
				"expiresAt" timestamptz not null,
				"createdAt" timestamptz not null,
				"updatedAt" timestamptz not null
			);
			create index on auth.verification (identifier);
			create table auth.attempt (
				bucket text not null,
				expires_at timestamptz not null,
				count integer not null,
				primary key (bucket, expires_at)
			);
			create index on auth.attempt (expires_at);
			revoke all on schema auth from public;
			grant usage on schema auth to retail_runtime;
			grant select, insert on auth."user", auth.account to retail_runtime;
			grant select, insert, delete on auth.session to retail_runtime;
			grant select, insert, update, delete on auth.attempt to retail_runtime;
		`.execute(db);
	},
};
