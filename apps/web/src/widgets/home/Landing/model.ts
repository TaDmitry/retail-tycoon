import type { AccountViewer } from '@/features/auth/account';

export type LandingState =
	| { kind: 'account'; viewer: AccountViewer }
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

export type GameRequest =
	| { kind: 'start-guest' }
	| { kind: 'start' }
	| { kind: 'continue' | 'replace'; saveVersion: string };

export async function checkLanding(reader: LandingReader, report: (state: LandingState) => void) {
	report({ kind: 'checking-viewer' });

	let viewer: Awaited<ReturnType<LandingReader['readViewer']>>;
	try {
		viewer = await reader.readViewer();
	} catch {
		report({ kind: 'viewer-error' });
		return;
	}

	if (viewer === 'guest') {
		report({ kind: 'guest' });
		return;
	}

	report({ kind: 'checking-save' });

	try {
		const save = await reader.readSave();
		report(save ? { kind: 'saved', saveVersion: save.version } : { kind: 'empty' });
	} catch {
		report({ kind: 'save-error' });
	}
}
