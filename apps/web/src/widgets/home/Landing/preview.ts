import type { LandingReader, LandingState } from './model';

export const previews = {
	'empty': { kind: 'empty' },
	'saved': { kind: 'saved', saveVersion: 'preview' },
	'checking-viewer': { kind: 'checking-viewer' },
	'checking-save': { kind: 'checking-save' },
	'viewer-error': { kind: 'viewer-error' },
	'save-error': { kind: 'save-error' },
} as const satisfies Record<string, LandingState>;

export type LandingPreview = keyof typeof previews;

export function isLandingPreview(value: string | string[] | undefined): value is LandingPreview {
	return typeof value === 'string' && Object.hasOwn(previews, value);
}

export function previewReader(preview: LandingPreview): LandingReader {
	const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 350));

	return {
		async readViewer() {
			await wait();
			if (preview === 'viewer-error') throw new Error('Preview account error');
			return 'account';
		},
		async readSave() {
			await wait();
			if (preview === 'save-error') throw new Error('Preview save error');
			return preview === 'saved' ? { version: previews.saved.saveVersion } : null;
		},
	};
}
