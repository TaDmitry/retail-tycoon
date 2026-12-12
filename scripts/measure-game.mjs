import { performance } from 'node:perf_hooks';
for (const perDay of [10, 30, 100]) {
	const history = Array.from({ length: 365 * perDay }, (_, i) => ({
		id: i + 1,
		day: 1 + Math.floor(i / perDay),
		outlet: 1,
		sku: i % 100,
		quantity: 1 + (i % 5),
		amountCents: 100 + (i % 10000),
		kind: 'sale',
	}));
	const json = JSON.stringify(history);
	function median(fn) {
		const times = Array.from({ length: 51 }, () => {
			const start = performance.now();
			fn();
			return performance.now() - start;
		});
		return times.sort((a, b) => a - b)[25].toFixed(2);
	}
	console.log(
		history.length,
		Buffer.byteLength(json),
		json.length * 2,
		median(() => JSON.stringify(history)),
		median(() => JSON.parse(json))
	);
}
