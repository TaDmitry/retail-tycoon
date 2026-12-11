import type { Linter } from 'eslint';
import { defineConfig, globalIgnores } from 'eslint/config';
import sort from 'eslint-plugin-simple-import-sort';
import tseslint from 'typescript-eslint';

import web from './apps/web/scripts/eslint/config.ts';
import webTests from './apps/web/scripts/eslint/test-config.ts';

const tsFiles = '**/*.{ts,mts,cts,tsx}';
const jsFiles = '**/*.{js,mjs,cjs,jsx}';

export default defineConfig(
	globalIgnores([
		'**/dist/**',
		'**/.next/**',
		'**/.cache/**',
		'**/next-env.d.ts',
		'**/coverage/**',
		'**/test-results/**',
		'**/playwright-report/**',
		'tmp/**',
	]),
	{ linterOptions: { reportUnusedDisableDirectives: 'error', reportUnusedInlineConfigs: 'error' } },
	...tseslint.configs.strictTypeChecked,
	...tseslint.configs.stylisticTypeChecked,
	{
		files: [tsFiles],
		rules: {
			'@typescript-eslint/await-thenable': 'error',
			'@typescript-eslint/no-floating-promises': ['error', { ignoreVoid: false }],
			'@typescript-eslint/no-misused-promises': 'error',
			'@typescript-eslint/require-await': 'error',
			'@typescript-eslint/return-await': ['error', 'error-handling-correctness-only'],
			'@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }],
		},
		languageOptions: {
			parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
		},
	},
	{ files: [jsFiles], extends: [tseslint.configs.disableTypeChecked] },
	{
		files: [tsFiles, jsFiles],
		plugins: { 'simple-import-sort': sort },
		rules: {
			'simple-import-sort/imports': 'error',
			'simple-import-sort/exports': 'error',
			'eqeqeq': 'error',
			'no-unassigned-vars': 'error',
			'no-useless-assignment': 'error',
			'preserve-caught-error': 'error',
		},
	},
	{
		files: ['apps/api/src/**/*.ts'],
		rules: { '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }] },
	},
	{
		files: ['apps/api/src/modules/**/{domain,application}/**/*.ts'],
		rules: {
			'no-restricted-imports': [
				'error',
				{
					patterns: [
						'@nestjs/*',
						'express',
						'kysely',
						'kysely/*',
						'pg',
						'**/infrastructure/*',
						'**/transport/*',
						'**/platform/*',
						'**/apps/web/*',
					],
				},
			],
		},
	},
	web satisfies Linter.Config,
	...webTests
);
