import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';

import {
	catalog,
	createGame,
	decodeGuest,
	encodeGuest,
	execute,
	pack,
	snapshot,
} from '../packages/game-core/index.ts';

const { chromium } = createRequire(new URL('../apps/web/package.json', import.meta.url))(
	'@playwright/test'
);
const browser = await chromium.launch();
try {
	const page = await browser.newPage();
	await page.route('http://127.0.0.1/**', (route) =>
		route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Probe</title>' })
	);
	await page.goto('http://127.0.0.1/');
	const start = createGame(randomUUID(), randomUUID());
	console.log(process.version, browser.version(), Buffer.byteLength(encodeGuest(start, [])));
	function median(fn) {
		const values = Array.from({ length: 11 }, () => {
			const begin = performance.now();
			fn();
			return performance.now() - begin;
		});
		return values.sort((a, b) => a - b)[5].toFixed(2);
	}
	async function measure(label, data) {
		const json = JSON.stringify(data);
		const stored = await page.evaluate((value) => {
			try {
				sessionStorage.setItem('retail.guest', value);
				return sessionStorage.getItem('retail.guest') === value;
			} catch (e) {
				return e.name;
			}
		}, json);
		console.log(
			label,
			Buffer.byteLength(json),
			median(() => JSON.stringify(data)),
			median(() => JSON.parse(json)),
			stored
		);
	}
	for (const width of [1, 4, 14]) {
		const cmd = {
			commandId: randomUUID(),
			gameId: start.id,
			revision: 1,
			outletId: 1,
			kind: 'buy',
			lines: catalog
				.slice(0, width)
				.map((p) => ({ productId: p.id, quantity: 10, unitCents: p.costCents })),
		};
		const result = execute(start, cmd);
		console.log('request', width, Buffer.byteLength(JSON.stringify(cmd)));
		const entry = pack(cmd, result.effect);
		// Size probes reuse a real receipt shape. These are not playable saves.
		for (const count of [3650, 10950, 36500]) {
			const entries = Array.from({ length: count }, () => [randomUUID(), ...entry.slice(1)]);
			await measure([width, count], { ...snapshot(start), operations: entries });
		}
	}
	let game = createGame(start.id, '00000000-0000-4000-8000-000000000001');
	const history = [];
	function apply(intent) {
		const cmd = {
			...intent,
			commandId: randomUUID(),
			gameId: game.id,
			revision: game.revision,
			outletId: 1,
		};
		const result = execute(game, cmd);
		if (result.error) throw Error(result.error);
		game = result.game;
		history.push(pack(cmd, result.effect));
	}
	for (let day = 1; day <= 365; day++) {
		const lines = game.outlet.stock.flatMap((row, i) =>
			row.quantity < 25
				? [
						{
							productId: row.productId,
							quantity: 25 - row.quantity,
							unitCents: catalog[i].costCents,
						},
					]
				: []
		);
		if (lines.length) apply({ kind: 'buy', lines });
		apply({ kind: 'advance', day });
	}
	const json = encodeGuest(game, history);
	if (!decodeGuest(JSON.parse(json))) throw Error('Invalid campaign');
	await measure(['campaign', history.length], JSON.parse(json));
	console.log(
		'decode ms',
		median(() => decodeGuest(JSON.parse(json))),
		'account snapshot bytes',
		Buffer.byteLength(JSON.stringify(snapshot(game))),
		'response bytes',
		Buffer.byteLength(JSON.stringify({ game }))
	);
	console.log(
		'quota',
		await page.evaluate(() => {
			let low = 0,
				high = 16 * 1024 * 1024;
			while (high - low > 1) {
				const size = Math.floor((low + high) / 2);
				try {
					sessionStorage.setItem('retail.guest', 'x'.repeat(size));
					low = size;
				} catch (e) {
					if (e.name !== 'QuotaExceededError') throw e;
					high = size;
				}
			}
			return low;
		})
	);
} finally {
	await browser.close();
}
