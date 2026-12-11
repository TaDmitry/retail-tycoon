import vitest from '@vitest/eslint-plugin';
import type { Linter } from 'eslint';
import playwright from 'eslint-plugin-playwright';
import testingLibrary from 'eslint-plugin-testing-library';

export default [
	{
		files: ['apps/web/src/**/*.{test,spec}.{ts,tsx}'],
		plugins: {
			...vitest.configs.recommended.plugins,
			...testingLibrary.configs['flat/react'].plugins,
		},
		rules: {
			...vitest.configs.recommended.rules,
			...testingLibrary.configs['flat/react'].rules,
			'vitest/expect-expect': 'error',
		},
	},
	{
		...playwright.configs['flat/recommended'],
		files: ['apps/web/e2e/**/*.{ts,tsx}'],
	},
] satisfies Linter.Config[];
