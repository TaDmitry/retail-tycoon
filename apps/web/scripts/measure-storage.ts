// After measure-load.ts, use only synthetic profiles and an intercepted test origin.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { chromium, firefox, webkit } from '@playwright/test';
import { decodeGuest } from '@retail-tycoon/game-core';

const names = ['1-fixed', '1-adaptive', '2-fixed', '2-adaptive'];
if (process.env.RETAIL_BENCH_FULL === '1') names.push('2-adaptive-full');
const fixtures = await Promise.all(
	names.map(async (name) => {
		const raw = await readFile(
			new URL('../../api/.cache/load/' + name + '.json', import.meta.url),
			'utf8'
		);
		assert.equal(decodeGuest(JSON.parse(raw))?.audit.status, 'balanced');
		return { name, raw, utf8Bytes: Buffer.byteLength(raw) };
	})
);
const origin = 'http://retail-storage.example.test';
let measured = 0;
for (const engine of process.env.RETAIL_BENCH_UI_ONLY === '1' ? [] : [chromium, firefox, webkit]) {
	const browser = await engine.launch().catch((reason: unknown) => {
		console.log(
			JSON.stringify({
				engine: engine.name(),
				status: 'unavailable',
				reason:
					reason instanceof Error
						? reason.message.split('\n').slice(0, 2).join(' ')
						: 'launch failed',
			})
		);
		return null;
	});
	if (!browser) continue;
	try {
		const context = await browser.newContext();
		await context.route(origin + '/**', async (route) => {
			await route.fulfill({
				status: 200,
				contentType: 'text/html',
				body: '<title>Synthetic storage benchmark</title>',
			});
		});
		const page = await context.newPage();
		await page.goto(origin);
		const result = await page.evaluate((samples) => {
			const limit = 16 * 1024 * 1024;
			const save = 'retail.guest';
			const pad = 'quota-probe';
			function allocate(size: number) {
				try {
					sessionStorage.setItem(pad, 'x'.repeat(size));
					return true;
				} catch (cause) {
					if (cause instanceof DOMException && cause.name === 'QuotaExceededError') return false;
					throw cause;
				}
			}
			function boundary() {
				let good = 0,
					bad = limit + 1;
				while (bad - good > 1) {
					const candidate = Math.floor((good + bad) / 2);
					if (allocate(candidate)) good = candidate;
					else bad = candidate;
				}
				if (!allocate(good)) throw Error('Nonrepeatable allocation');
				return { good, observed: bad <= limit };
			}
			const emptySlotLimit = boundary();
			sessionStorage.removeItem(pad);
			const results = samples.map(({ name, raw, utf8Bytes }) => {
				const time: number[] = [];
				for (let sample = 0; sample < 28; sample++) {
					const value = sample % 2 === 0 ? raw : raw + ' ';
					const t = performance.now();
					sessionStorage.setItem(save, value);
					if (sample >= 3) time.push(performance.now() - t);
				}
				time.sort((a, b) => a - b);
				sessionStorage.setItem(save, raw);
				const headroom = boundary();
				const previous = sessionStorage.getItem(save);
				let quota = false;
				try {
					sessionStorage.setItem(save, raw + ' '.repeat(16384));
				} catch (cause) {
					if (!(cause instanceof DOMException) || cause.name !== 'QuotaExceededError') throw cause;
					quota = true;
				}
				const retained = sessionStorage.getItem(save) === previous && previous === raw;
				sessionStorage.removeItem(pad);
				sessionStorage.setItem(save, raw + ' ');
				const recovered = sessionStorage.getItem(save) === raw + ' ';
				sessionStorage.removeItem(save);
				return {
					name,
					utf8Bytes,
					codeUnits: raw.length,
					medianWriteMs: time[12],
					p95WriteMs: time[23],
					remainingAsciiCodeUnits: headroom.good,
					quota,
					retained,
					recovered,
				};
			});
			return {
				emptyAsciiCapacity: emptySlotLimit.good,
				limitObserved: emptySlotLimit.observed,
				results,
			};
		}, fixtures);
		assert(result.limitObserved);
		assert(result.results.every((row) => row.quota && row.retained && row.recovered));
		console.log(JSON.stringify({ engine: engine.name(), version: browser.version(), ...result }));
		measured++;
		await context.close();
	} finally {
		await browser.close();
	}
}
if (process.env.RETAIL_BENCH_UI_ONLY !== '1')
	assert(measured > 0, 'No installed browsers could run the storage benchmark.');

if (process.env.RETAIL_BENCH_UI_URL) {
	const address = new URL(process.env.RETAIL_BENCH_UI_URL);
	assert.equal(address.protocol, 'http:');
	assert.equal(address.hostname, '127.0.0.1');
	assert.equal(address.port, '33100', 'Use the isolated production Web port');
	const frozen =
		process.env.RETAIL_BENCH_V7_UI === '1'
			? {
					name: '2-adaptive-v7',
					raw: await readFile(
						new URL('../../api/.cache/load/baseline-2-adaptive.json', import.meta.url),
						'utf8'
					),
				}
			: fixtures.find(({ name }) => name === '2-adaptive');
	assert(frozen);
	const mode = process.env.RETAIL_BENCH_UI_BATCH === '1' ? 'batch' : 'single';
	const browser = await chromium.launch();
	try {
		for (const days of [7, 30] as const) {
			const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
			try {
				const page = await context.newPage();
				await page.addInitScript((raw) => {
					if (!sessionStorage.getItem('retail.guest')) sessionStorage.setItem('retail.guest', raw);
				}, frozen.raw);
				await page.goto(new URL('/en?game=guest', address).href);
				await page.getByText('Day 310 of 365', { exact: true }).waitFor();
				const next = page.getByRole('button', { name: 'Next day', exact: true });
				if (mode === 'batch') {
					await page.getByRole('button', { name: 'Run several days', exact: true }).click();
					await page.getByRole('combobox', { name: 'Period' }).selectOption(String(days));
				}
				interface Probe {
					stop: () => Promise<{
						elapsedMs: number;
						frames: number;
						rafP95Ms: number;
						rafMaxMs: number;
						longTasks: number | null;
						longTaskMs: number | null;
					}>;
				}
				await page.evaluate(() => {
					let id = 0,
						previous = performance.now();
					const started = previous,
						gaps: number[] = [],
						long: number[] = [];
					const observer = PerformanceObserver.supportedEntryTypes.includes('longtask')
						? new PerformanceObserver((list) => {
								long.push(...list.getEntries().map((entry) => entry.duration));
							})
						: null;
					observer?.observe({ type: 'longtask' });
					function frame(time: number) {
						gaps.push(time - previous);
						previous = time;
						id = requestAnimationFrame(frame);
					}
					id = requestAnimationFrame(frame);
					(window as Window & { qaProbe?: Probe }).qaProbe = {
						stop: () =>
							new Promise((resolve) => {
								requestAnimationFrame(() => {
									cancelAnimationFrame(id);
									for (const entry of observer?.takeRecords() ?? []) long.push(entry.duration);
									observer?.disconnect();
									const frames = gaps.toSorted((a, b) => a - b);
									resolve({
										elapsedMs: performance.now() - started,
										frames: frames.length,
										rafP95Ms: frames[Math.ceil(frames.length * 0.95) - 1] ?? 0,
										rafMaxMs: frames.at(-1) ?? 0,
										longTasks: observer ? long.length : null,
										longTaskMs: observer ? long.reduce((sum, t) => sum + t, 0) : null,
									});
								});
							}),
					};
				});
				if (mode === 'batch') {
					await page.getByRole('button', { name: 'Confirm batch', exact: true }).click();
				} else {
					for (let day = 310; day < 310 + days; day++) {
						await next.click();
						await page
							.getByRole('heading', { name: 'Day report ' + String(day), exact: true })
							.waitFor();
					}
				}
				const finalDay = 310 + days;
				await page.getByText('Day ' + String(finalDay) + ' of 365', { exact: true }).waitFor();
				const trace = await page.evaluate(
					async () => await (window as Window & { qaProbe?: Probe }).qaProbe?.stop()
				);
				assert(trace && trace.frames > 0);
				const saved = await page.evaluate(() => sessionStorage.getItem('retail.guest'));
				assert.equal(decodeGuest(JSON.parse(saved ?? 'null'))?.game.day, finalDay);
				console.log(
					JSON.stringify({
						browser: browser.version(),
						mode,
						fixture: frozen.name,
						startDay: 310,
						days,
						...trace,
					})
				);
			} finally {
				await context.close();
			}
		}
	} finally {
		await browser.close();
	}
}
