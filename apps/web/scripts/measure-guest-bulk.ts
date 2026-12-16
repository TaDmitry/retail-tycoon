// Isolated Chromium benchmark of actual batch source. No production UI or network listener.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { chromium } from '@playwright/test';
import { decodeGuest } from '@retail-tycoon/game-core';
import ts from 'typescript';

import { decodeGuestStorage } from '../src/features/game/session/guest-storage.ts';

assert.equal(
	process.env.RETAIL_ISOLATED_BENCHMARK,
	'1',
	'Use only the synthetic benchmark fixture'
);
const raw = await readFile(
	new URL('../../api/.cache/load/2-adaptive.json', import.meta.url),
	'utf8'
);
const fixture = decodeGuest(JSON.parse(raw));
assert(fixture?.audit.status === 'balanced' && fixture.game.day === 310);
const origin = 'http://retail-batch.example.test';
const browser = await chromium.launch();
const modulePaths = {
	'/bulk/index.ts': new URL('../src/features/game/bulk/index.ts', import.meta.url),
	'/session/index.ts': new URL('../src/features/game/session/index.ts', import.meta.url),
	'/session/guest-storage': new URL(
		'../src/features/game/session/guest-storage.ts',
		import.meta.url
	),
} as const;
const cachedSources = new Map<string, string>();
const key = 'const step = advanceSteps(plan.mode, signal);';
try {
	for (const days of [7, 30] as const) {
		let expected: string | undefined;
		for (let repeat = 0; repeat < 3; repeat++) {
			for (const cached of repeat % 2 ? [true, false] : [false, true]) {
				const context = await browser.newContext();
				try {
					await context.route(origin + '/**', async (route) => {
						const { pathname } = new URL(route.request().url());
						if (pathname === '/') {
							await route.fulfill({
								status: 200,
								contentType: 'text/html',
								body: '<title>Batch comparison</title>',
							});
							return;
						}
						if (!/^\/core\/[a-z-]+\.ts$/u.test(pathname) && !Object.hasOwn(modulePaths, pathname)) {
							await route.abort();
							return;
						}
						const sourceKey = pathname + (cached ? ':hot' : ':cold');
						let body = cachedSources.get(sourceKey);
						if (!body) {
							const source = pathname.startsWith('/core/')
								? new URL(
										'../../../packages/game-core/' + pathname.slice('/core/'.length),
										import.meta.url
									)
								: modulePaths[pathname as keyof typeof modulePaths];
							let input = await readFile(source, 'utf8');
							if (pathname === '/bulk/index.ts' && !cached) {
								assert(input.includes(key), 'The benchmark must make only the guest cursor cold');
								input = input.replace(
									key,
									'const step = (cmd) => advanceSteps(plan.mode, signal)(cmd);'
								);
							}
							body = ts
								.transpileModule(input, {
									compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
								})
								.outputText.replaceAll('@retail-tycoon/game-core', '/core/index.ts')
								.replaceAll('@/features/game/session', '/session/index.ts');
							cachedSources.set(sourceKey, body);
						}
						await route.fulfill({ status: 200, contentType: 'text/javascript', body });
					});
					const page = await context.newPage();
					await page.goto(origin);
					const result = await page.evaluate(
						async ({ raw, days }) => {
							const sessionModule = '/session/index.ts';
							const bulkModule = '/bulk/index.ts';
							const { readGuest } = (await import(
								sessionModule
							)) as typeof import('../src/features/game/session/index');
							const { createBulk, runBulk } = (await import(
								bulkModule
							)) as typeof import('../src/features/game/bulk/index');
							let id = 0;
							Object.defineProperty(crypto, 'randomUUID', {
								value: () => '850b9561-2a62-4000-8000-' + String(++id).padStart(12, '0'),
							});
							sessionStorage.setItem('retail.guest', raw);
							const saved = await readGuest();
							if (saved.kind !== 'saved') throw Error('Unreadable starting position');
							const plan = createBulk('guest', saved.game, days);
							const traces: number[] = [];
							const observer = new PerformanceObserver((list) => {
								for (const entry of list.getEntries()) traces.push(entry.duration);
							});
							observer.observe({ type: 'longtask' });
							const started = performance.now();
							const result = await runBulk(plan, () => undefined);
							const elapsedMs = performance.now() - started;
							await new Promise<number>((resolve) => requestAnimationFrame(resolve));
							for (const entry of observer.takeRecords()) traces.push(entry.duration);
							observer.disconnect();
							return {
								phase: result.phase,
								steps: result.receipts.length,
								elapsedMs,
								longTasks: traces.length,
								longTaskMs: traces.reduce((sum, time) => sum + time, 0),
								raw: sessionStorage.getItem('retail.guest'),
							};
						},
						{ raw, days }
					);
					const { raw: saved, ...sample } = result;
					assert.equal(sample.phase, 'complete');
					assert.equal(sample.steps, days);
					assert(saved);
					const persisted = decodeGuest(await decodeGuestStorage(saved));
					assert(persisted?.game.day === 310 + days && persisted.audit.status === 'balanced');
					const digest = createHash('sha256').update(saved).digest('hex');
					expected ??= digest;
					assert.equal(digest, expected, 'Committed guest bytes differ with the cursor enabled');
					console.log(
						JSON.stringify({
							browser: browser.version(),
							days,
							repeat: repeat + 1,
							cached,
							...sample,
						})
					);
				} finally {
					await context.close();
				}
			}
		}
	}
} finally {
	await browser.close();
}
