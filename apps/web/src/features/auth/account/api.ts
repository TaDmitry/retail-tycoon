import { z } from 'zod';

const viewerSchema = z.object({
	user: z.object({ email: z.string(), emailVerified: z.boolean() }).nullable(),
});
export type AccountViewer = NonNullable<z.infer<typeof viewerSchema>['user']>;

export class AccountRequestError extends Error {
	constructor(readonly status: number) {
		super('Account request failed');
	}
}

export async function accountRequest(
	operation: 'session' | 'register' | 'login' | 'logout',
	credentials?: { email: string; password: string },
	signal?: AbortSignal
) {
	const response = await fetch('/api/auth/' + operation, {
		credentials: 'same-origin',
		cache: 'no-store',
		signal,
		...(operation === 'session'
			? {}
			: {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(credentials ?? {}),
				}),
	});
	if (!response.ok) throw new AccountRequestError(response.status);
	return viewerSchema.parse(await response.json()).user;
}
