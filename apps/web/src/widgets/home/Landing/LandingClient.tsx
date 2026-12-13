'use client';
import type { ReactNode } from 'react';

import { type LandingCopy, LandingView } from './LandingView';
export function LandingClient({
	copy,
	languages,
	intro,
}: {
	copy: LandingCopy;
	languages: ReactNode;
	intro: ReactNode;
}) {
	return (
		<LandingView
			copy={copy}
			languages={languages}
			intro={intro}
			initialState={{ kind: 'checking-viewer' }}
			live
		/>
	);
}
