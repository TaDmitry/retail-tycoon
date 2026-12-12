import { version } from '@retail-tycoon/game-core';

import { accountRequest, type AccountViewer } from '@/features/auth/account';
import { accountGame } from '@/features/game/session';

import type { LandingReader } from './model';

export function sessionReader(
	signal: AbortSignal,
	setViewer: (viewer: AccountViewer | null) => void,
	known?: AccountViewer
): LandingReader {
	return {
		async readViewer() {
			const current = known ?? (await accountRequest('session', undefined, signal));
			if (!signal.aborted) setViewer(current);
			return current ? 'account' : 'guest';
		},
		async readSave() {
			const game = await accountGame(undefined, signal);
			return game ? { version: version(game) } : null;
		},
	};
}
