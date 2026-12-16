import assert from 'node:assert/strict';

import {
	activeAd,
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
	type MarketingOfferId,
	operationRows,
	outletRules,
	pack,
} from '@retail-tycoon/game-core';

type Product = (typeof outletRules.kiosk.products)[number];
type Policy =
	| { mode: 'none' }
	| {
			mode: 'manual' | 'adaptive' | 'fixed' | 'supplier' | 'combined';
			offerId?: MarketingOfferId;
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
	advertising: {
		mode: 'manual',
		offerId: 'online',
		retail: (p) => Math.round(p.marketCents + 0.5 * p.costCents),
		stock: 3,
	},
	combined: {
		mode: 'combined',
		offerId: 'combined',
		retail: (p) => Math.round(p.marketCents + 0.5 * p.costCents),
		stock: 3,
	},
};
function play(i: number, policy: Policy, profile: 2 | 3) {
	const seed = '00000000-0000-4000-8000-' + String(i).padStart(12, '0');
	let seq = 0,
		game = createGame('20000000-0000-4000-8000-000000000001', seed, profile);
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
				if (
					open &&
					policy.offerId &&
					!activeAd(game, outlet.id) &&
					availableBusiness(game) >= 100_000
				) {
					send({ kind: 'advertise', offerId: policy.offerId, replaceCampaignId: null }, outlet.id);
				}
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
					if (
						open &&
						(policy.mode === 'supplier' || policy.mode === 'combined') &&
						p.id === 'bread'
					) {
						if (game.day === open)
							send({ kind: 'supply-contract', productId: p.id, quantity: 75 }, outlet.id);
						continue;
					}
					if (
						open &&
						(policy.mode === 'fixed' || policy.mode === 'adaptive' || policy.mode === 'combined')
					) {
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
									mode: policy.mode === 'fixed' ? 'fixed' : 'adaptive',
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
	const ops = restored.commands.flatMap(operationRows);
	const deliveries = ops.filter((row) => row.type === 'buy' && row.source === 'contract');
	const ads = ops.filter((row) => row.type === 'marketing');
	const events = restored.commands.flatMap(({ result }) =>
		result.kind === 'advance' ? (result.events ?? []) : []
	);
	if (profile === 2) assert.equal(events.length, 0);
	assert.equal(
		game.marketingCents,
		ads.reduce((sum, row) => sum + (row.outflow ?? 0), 0)
	);
	if (policy.mode === 'supplier' || policy.mode === 'combined') assert(deliveries.length > 0);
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
		marketingSpentCents: game.marketingCents,
		events: events.length,
		eventLossCents: events.reduce(
			(sum, row) => sum + row.cashLossCents + (row.stockLoss?.costCents ?? 0),
			0
		),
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
for (const profile of [2, 3] as const) {
	let careful: number[] = [];
	for (const [name, p] of Object.entries(policies)) {
		if (p.mode !== 'none' && p.offerId && profile === 2) continue;
		const runs = Array.from({ length: 12 }, (_, i) => play(i + 1, p, profile));
		if (name === 'careful') careful = runs.map((r) => r.cap);
		const pairedAgainstCareful =
			name === 'advertising'
				? bounds(
						runs.map((r, i) => {
							const control = careful[i];
							assert(control !== undefined);
							return Math.round((r.cap - control) * 100) / 100;
						})
					)
				: null;
		console.log(
			JSON.stringify({
				name,
				profile,
				n: runs.length,
				win: runs.filter((r) => r.win).length,
				bankrupt: runs.filter((r) => r.bankrupt).length,
				capital: bounds(runs.map((r) => r.cap)),
				day: bounds(runs.map((r) => r.day)),
				network: bounds(runs.map((r) => r.open)),
				profit: bounds(runs.map((r) => r.profit)),
				deliveries: bounds(runs.map((r) => r.deliveries)),
				supplierInflowCents: bounds(runs.map((r) => r.supplierInflowCents)),
				marketingSpentCents: bounds(runs.map((r) => r.marketingSpentCents)),
				events: bounds(runs.map((r) => r.events)),
				eventLossCents: bounds(runs.map((r) => r.eventLossCents)),
				pairedAgainstCareful,
				typical: runs[0],
			})
		);
	}
}
