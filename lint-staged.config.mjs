export default {
	'*.{js,mjs,ts,tsx,json,scss,css,yml,yaml}': 'prettier --check',
	'*.md': ['prettier --check', 'markdownlint-cli2 "#**/PRODUCT.md" "#**/001-foundation-prompt.md"'],
};
