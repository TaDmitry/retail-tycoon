'use client';

import type { ReactNode } from 'react';

import { type LandingCopy, LandingView } from './LandingView';
import { type LandingPreview, previewReader, previews } from './preview';

export function LandingClient({
	copy,
	languages,
	intro,
	preview,
}: {
	copy: LandingCopy;
	languages: ReactNode;
	intro: ReactNode;
	preview?: LandingPreview;
}) {
	const scenario = process.env.NODE_ENV === 'development' ? preview : undefined;

	return (
		<LandingView
			copy={copy}
			languages={languages}
			intro={intro}
			initialState={scenario ? previews[scenario] : { kind: 'checking-viewer' }}
			reader={scenario ? previewReader(scenario) : undefined}
			preview={scenario !== undefined}
			live={scenario === undefined}
		/>
	);
}
