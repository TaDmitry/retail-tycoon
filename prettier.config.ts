import type { Config } from 'prettier';

export default {
	useTabs: true,
	tabWidth: 2,
	trailingComma: 'es5',
	semi: true,
	singleQuote: true,
	jsxSingleQuote: true,
	printWidth: 100,
	endOfLine: 'lf',
	bracketSpacing: true,
	bracketSameLine: false,
	arrowParens: 'always',
	quoteProps: 'consistent',
	singleAttributePerLine: true,
	proseWrap: 'preserve',
	htmlWhitespaceSensitivity: 'css',
	overrides: [
		{
			files: ['*.md', '*.mdx'],
			options: {
				proseWrap: 'always',
			},
		},
		{
			files: ['*.html', '*.htm'],
			options: {
				htmlWhitespaceSensitivity: 'strict',
			},
		},
	],
} satisfies Config;
