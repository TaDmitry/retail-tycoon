import type { AccountAction } from '@/features/game/session';

export type LandingState =
	| { kind: 'guest' | 'checking-viewer' | 'viewer-error' }
	| { kind: 'empty' | 'checking-save' | 'save-error' }
	| { kind: 'saved'; saveVersion: string };

export interface LandingReader {
	readViewer: () => Promise<'guest' | 'account'>;
	readSave: () => Promise<{ version: string } | null>;
}

export interface AuthRequest {
	mode: 'signIn' | 'register';
	intent: 'home' | 'play';
}

export type GameRequest = { kind: 'start-guest' } | AccountAction;

export async function checkLanding(
	reader: LandingReader,
	report: (state: LandingState) => void,
	signal?: AbortSignal
) {
	if (signal?.aborted) return;
	report({ kind: 'checking-viewer' });

	let viewer: Awaited<ReturnType<LandingReader['readViewer']>>;
	try {
		viewer = await reader.readViewer();
	} catch {
		if (!signal?.aborted) report({ kind: 'viewer-error' });
		return;
	}

	if (signal?.aborted) return;
	if (viewer === 'guest') {
		report({ kind: 'guest' });
		return;
	}

	report({ kind: 'checking-save' });

	try {
		const save = await reader.readSave();
		if (!signal?.aborted)
			report(save ? { kind: 'saved', saveVersion: save.version } : { kind: 'empty' });
	} catch {
		if (!signal?.aborted) report({ kind: 'save-error' });
	}
}
