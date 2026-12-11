import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const staged = process.argv.includes('--staged');
const args = staged
	? ['ls-files', '-z']
	: ['ls-files', '-z', '--cached', '--others', '--exclude-standard'];
const files = new Set(execFileSync('git', args, { encoding: 'utf8' }).split('\0').filter(Boolean));
const privatePaths =
	/(?:^|\/)(?:\.env(?!\.example(?:$|\/))[^/]*|node_modules|\.next|\.cache|coverage|test-results|dist)(?:\/|$)|\.(?:key|pem|dump|log)$/iu;
const secretPatterns = [
	/-----BEGIN [A-Z ]*PRIVATE KEY-----/u,
	/\b(?:gh[pousr]_[\da-z]{30,}|github_pat_[\da-z_]{30,}|npm_[\da-z]{30,}|AKIA[A-Z0-9]{16})\b/iu,
	/\beyJ[\da-z_-]+\.[\da-z_-]+\.[\da-z_-]{16,}\b/iu,
	/(?:github\.com[:/][\w.-]+\/ZIVQOR|[A-Z]:[\\/][^\r\n]*[\\/]ZIVQOR)/iu,
];

let errors = 0;
function fail(message, file) {
	console.error(message + ' ' + file);
	errors += 1;
}

for (const file of files) {
	if (privatePaths.test(file)) fail('Private or generated path:', file);
	if (!existsSync(file) && !staged) continue;
	if (!/\.(?:md|mjs|tsx?|[jy]s(?:on)?|ya?ml|scss|css|sh|example)$/iu.test(file)) continue;
	const contents = staged
		? execFileSync('git', ['show', ':' + file], { encoding: 'utf8' })
		: readFileSync(file, 'utf8');

	if (
		file !== 'scripts/check-files.mjs' &&
		secretPatterns.some((pattern) => pattern.test(contents))
	)
		fail('Sensitive pattern in:', file);

	if (!file.endsWith('.md')) continue;
	for (const match of contents.matchAll(/\]\(([^()\s]+)\)/gu)) {
		const link = match[1];
		if (link.startsWith('#') || /^(?:[a-z]+:|\/\/)/iu.test(link)) continue;
		const target = path.posix.normalize(
			path.posix.join(path.posix.dirname(file), decodeURIComponent(link.split(/[?#]/u)[0]))
		);
		if (!files.has(target) && (staged || !existsSync(target)))
			fail('Broken link in ' + file + ':', link);
	}
}

if (errors) process.exitCode = 1;
else console.log('Project file and Markdown link checks passed.');
