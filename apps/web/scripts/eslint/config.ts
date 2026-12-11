import next from '@next/eslint-plugin-next';
import type { Linter } from 'eslint';
import hooks from 'eslint-plugin-react-hooks';

import architectureBoundaries from './rules/architectureBoundaries.ts';

export default {
	files: ['apps/web/src/**/*.{ts,tsx}'],
	plugins: {
		'@next/next': next,
		'react-hooks': { meta: hooks.meta, rules: hooks.rules },
		'architecture': { rules: { boundaries: architectureBoundaries } },
	},
	settings: { next: { rootDir: 'apps/web/' } },
	rules: {
		...next.configs.recommended.rules,
		...hooks.configs.flat.recommended.rules,
		'architecture/boundaries': 'error',
	},
} satisfies Linter.Config;
