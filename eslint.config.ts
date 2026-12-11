import type { Linter } from 'eslint';
import { defineConfig, globalIgnores } from 'eslint/config';
import sort from 'eslint-plugin-simple-import-sort';
import tseslint from 'typescript-eslint';

import web from './apps/web/scripts/eslint/config.ts';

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
	...tseslint.configs.strictTypeChecked,
	...tseslint.configs.stylisticTypeChecked,
	{
		files: [tsFiles],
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
	web satisfies Linter.Config
);
