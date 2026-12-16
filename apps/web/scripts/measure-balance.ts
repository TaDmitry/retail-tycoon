import assert from 'node:assert/strict';

import {
	availableBusiness,
	type Command,
	confirmedProfit,
	createGame,
	decodeGuest,
	developmentQuote,
	encodeGuest,
	type Entry,
	execute,
	type Intent,
	operationRows,
	outletRules,
	pack,
} from '@retail-tycoon/game-core';

type Product = (typeof outletRules.kiosk.products)[number];
type Policy =
	| { mode: 'none' }
	| {
			mode: 'manual' | 'adaptive' | 'fixed' | 'supplier';
			retail: (p: Product) => number;
			stock: number;
	  };
const policies: Record<string, Policy> = {
	empty: { mode: 'none' },
	loss: { mode: 'manual', retail: (p) => Math.max(1, Math.round(0.5 * p.costCents)), stock: 3 },
	market: { mode: 'manual', retail: (p) => p.marketCents, stock: 3 },
	careful: {
		mode: 'manual',
		retail: (p) => Math.round(p.marketCents + 0.5 * p.costCents),
		stock: 3,
	},
	expensive: {
		mode: 'manual',
		retail: (p) => Math.round(p.marketCents + 0.7 * p.costCents),
		stock: 3,
	},
	adaptive: {
		mode: 'adaptive',
		retail: (p) => Math.round(p.marketCents + 0.5 * p.costCents),
		stock: 3,
	},
	fixed: { mode: 'fixed', retail: (p) => Math.round(p.marketCents + 0.5 * p.costCents), stock: 3 },
	supplier: {
		mode: 'supplier',
		retail: (p) => Math.round(p.marketCents + 0.5 * p.costCents),
		stock: 3,
	},
};
function play(i: number, policy: Policy) {
	const seed = '00000000-0000-4000-8000-' + String(i).padStart(12, '0');
	let seq = 0,
		game = createGame('20000000-0000-4000-8000-000000000001', seed);
	let upgrade = 0,
		open = 0,
		checks = 0,
		purchased = 0,
		skipped = 0;
	const entries: Entry[] = [];
	function send(intent: Intent, outletId: number | null) {
		const commandId = '10000000-0000-4000-8000-' + String(++seq).padStart(12, '0');
		const cmd: Command = {
			...intent,
			outletId,
			commandId,
			gameId: game.id,
			revision: game.revision,
		};
		const result = execute(game, cmd);
		if ('error' in result) throw Error(JSON.stringify({ seed, day: game.day, intent, result }));
		game = result.game;
		entries.push(pack(cmd, result.effect));
		if (result.effect.kind === 'advance' && result.effect.report.automation) {
			const a = result.effect.report.automation;
			checks += a.checked;
			purchased += a.purchased;
			skipped += a.skipped;
		}
	}
	while (game.status === 'active') {
		if (policy.mode !== 'none') {
			if (!developmentQuote(game, 'upgrade', 1).error) {
				upgrade = game.day;
				send({ kind: 'upgrade' }, 1);
			} else if (!developmentQuote(game, 'open', 2).error) {
				open = game.day;
				send({ kind: 'open' }, 2);
			}
			for (const outlet of game.outlets) {
				let budget = availableBusiness(game),
					room = outlet.capacity - outlet.stock.reduce((sum, row) => sum + row.quantity, 0);
				const lines = [];
				for (const [j, p] of outletRules[outlet.type].products.entries()) {
					const row = outlet.stock[j];
					assert(row);
					const retailCents = policy.retail(p);
					const threshold = p.baseDemand * (outlet.type === 'kiosk' ? 2 : policy.stock);
					if (row.retailCents !== retailCents)
						send({ kind: 'price', productId: p.id, retailCents }, outlet.id);
					if (open && policy.mode === 'supplier' && p.id === 'bread') {
						if (game.day === open)
							send({ kind: 'supply-contract', productId: p.id, quantity: 75 }, outlet.id);
						continue;
					}
					if (open && (policy.mode === 'fixed' || policy.mode === 'adaptive')) {
						if (game.day === open)
							send(
								{
									kind: 'rule',
									productId: p.id,
									quantity: threshold,
									threshold,
									enabled: true,
									maxUnitCents: p.costCents,
									maxBudgetCents: null,
									mode: policy.mode,
									coverageDays: 3,
								},
								outlet.id
							);
					} else {
						const quantity = Math.min(
							room,
							threshold - row.quantity,
							Math.floor(budget / p.costCents)
						);
						if (quantity > 0) {
							lines.push({ productId: p.id, unitCents: p.costCents, quantity });
							budget -= quantity * p.costCents;
							room -= quantity;
						}
					}
				}
				if (lines.length) send({ kind: 'buy', lines }, outlet.id);
			}
		}
		send({ kind: 'advance', day: game.day }, null);
	}
	const stock = game.outlets
		.flatMap((outlet) => outlet.stock)
		.reduce((sum, row) => sum + row.totalCostCents, 0);

	const restored = decodeGuest(JSON.parse(encodeGuest(game, entries)));
	assert(restored?.audit.status === 'balanced');
	const deliveries = restored.commands
		.flatMap(operationRows)
		.filter((row) => row.type === 'buy' && row.source === 'contract');
	if (policy.mode === 'supplier') assert(deliveries.length > 0);
	else assert.equal(deliveries.length, 0);
	const cap = (game.businessCents + stock) / 100;
	const win = cap >= 100_000 && game.status === 'complete' && game.stage === 'chain';
	assert.equal(
		game.campaign?.result,
		game.status === 'bankrupt' ? 'bankrupt' : win ? 'won' : 'lost'
	);
	return {
		cap,
		win,
		deliveries: deliveries.length,
		supplierInflowCents: deliveries.reduce((sum, row) => sum + (row.inventoryCents ?? 0), 0),
		day: game.day,
		bankrupt: game.status === 'bankrupt',
		upgrade,
		open,
		profit: Number(confirmedProfit(game)) / 100,
		checks,
		purchased,
		skipped,
	};
}
function bounds(values: number[]) {
	const v = values.toSorted((a, b) => a - b);
	const first = v[0],
		last = v.at(-1),
		a = v[Math.floor((v.length - 1) / 2)],
		b = v[Math.floor(v.length / 2)];
	assert(first !== undefined && last !== undefined && a !== undefined && b !== undefined);
	return { min: first, median: (a + b) / 2, max: last };
}
console.log(
	JSON.stringify({
		node: process.version,
		seedRange: 'UUID suffix decimal 0001–0012',
		targetCapitalUsd: 100_000,
	})
);
for (const [name, p] of Object.entries(policies)) {
	const runs = Array.from({ length: 12 }, (_, i) => play(i + 1, p));
	console.log(
		JSON.stringify({
			name,
			n: runs.length,
			win: runs.filter((r) => r.win).length,
			bankrupt: runs.filter((r) => r.bankrupt).length,
			capital: bounds(runs.map((r) => r.cap)),
			day: bounds(runs.map((r) => r.day)),
			network: bounds(runs.map((r) => r.open)),
			profit: bounds(runs.map((r) => r.profit)),
			deliveries: bounds(runs.map((r) => r.deliveries)),
			supplierInflowCents: bounds(runs.map((r) => r.supplierInflowCents)),
			typical: runs[0],
		})
	);
}
