import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

import * as g from '@retail-tycoon/game-core';
export const scenarioUuid = (p: string, n: number) =>
	p + '0000000-0000-4000-8000-' + String(n).padStart(12, '0');
const strategies = [
	'idle',
	'market',
	'loss',
	'wrong-price',
	'overstock',
	'withdraw',
	'early-expand',
	'passive-fixed',
	'passive-adaptive',
	'passive-fixed-bad-auto',
	'passive-adaptive-bad-auto',
	'passive-fixed-auto',
	'passive-adaptive-auto',
	'responsive-fixed',
	'responsive-adaptive',
	'passive-fixed-best-auto',
	'passive-adaptive-best-auto',
	'careful',
	'selective',
	'smart',
	'supplier',
	'supplier-buffered',
	'advertising',
	'advertising-empty',
	'combined',
	'event-control',
	'event-good',
	'event-bad',
	'recovery',
	'early-recovery',
	'late-recovery',
] as const;
type Strategy = (typeof strategies)[number];

// A generous passive control: choose the best one-time shelf price using both published market
// bands and unlimited-stock expected demand. Actual stock, ads and random draws are not inputs.
function frozenPrice(game: g.Game, outletType: g.OutletType, product: g.Product) {
	const band = g.marketBand(game, outletType);
	const nextDay = band?.nextDay;
	if (!nextDay) return Math.round(product.marketCents + product.costCents * 0.5);
	const a = g.marketReferenceCents(game, outletType, product);
	const b = g.marketReferenceCents({ ...game, day: nextDay }, outletType, product);
	let pick = product.costCents,
		score = -Infinity;
	for (let price = product.costCents; price <= 2 * Math.max(a, b); price++) {
		const opportunity =
			(price - product.costCents) * (g.attraction(price, a) + g.attraction(price, b));
		if (opportunity > score) {
			pick = price;
			score = opportunity;
		}
	}
	return pick;
}

export function play(
	seed: number,
	mode: Strategy,
	markup = 0.5,
	upto = 365,
	profile: g.EconomyVersion = g.currentEconomyVersion,
	hooks: { stock?: number; cover?: number; overstock?: { kiosk: number; store: number } } = {}
) {
	let game = g.createGame(scenarioUuid('2', 1), scenarioUuid('0', seed), profile),
		serial = 0,
		ads = 0,
		eventCount = 0,
		supply = 0,
		wholesaleSavings = 0,
		auto = 0,
		noDays = 0,
		cashLoss = 0,
		stockLoss = 0,
		rents = 0;
	const entries: g.Entry[] = [];
	const timeline: {
		upgrade: number | null;
		open: number | null;
		archived: g.CampaignOutcome | null;
	} = { upgrade: null, open: null, archived: null };
	const send = (i: g.Intent, outletId: number | null = null) => {
		const cmd: g.Command = {
			...i,
			gameId: game.id,
			revision: game.revision,
			commandId: scenarioUuid('1', ++serial),
			outletId,
		};
		const old = game;
		const r = g.execute(game, cmd);
		if ('error' in r) throw Error(JSON.stringify({ seed, mode, day: old.day, cmd, r }));
		game = r.game;
		if (timeline.archived) assert.strictEqual(game.campaign, timeline.archived);
		entries.push(g.pack(cmd, r.effect));
		const e = r.effect;
		if (e.kind === 'advance') {
			assert.equal(game.businessCents - old.businessCents, e.report.cashCents);
			noDays++;
			eventCount += e.events?.length ?? 0;
			for (const x of e.events ?? []) {
				cashLoss += x.cashLossCents;
				stockLoss += x.stockLoss?.costCents ?? 0;
			}
			const received = (e.deliveries ?? []).filter((x) => x.reason === 'purchased');
			supply += received.length;
			wholesaleSavings += received.reduce(
				(sum, x) => sum + (x.baseUnitCents - x.unitCents) * x.quantity,
				0
			);
			auto += e.report.automation?.purchased ?? 0;
			rents += (e.report.outlets ?? [e.report]).reduce(
				(sum, r) => sum + (r.rent?.status === 'paid' ? r.rent.amountCents : 0),
				0
			);
		} else if (e.kind === 'advertise') ads += e.campaign.costCents;
		else if (e.kind === 'upgrade') timeline.upgrade = old.day;
		else if (e.kind === 'open') timeline.open = old.day;
		else if (e.kind === 'continue-free-play') {
			assert(game.campaign);
			timeline.archived = game.campaign;
		}
	};
	const responsive = mode.startsWith('responsive'),
		passive = mode.startsWith('passive'),
		passiveAuto = mode.endsWith('-auto'),
		adapt = mode.includes('adaptive');
	const all = mode === 'combined',
		contract =
			all || mode === 'supplier' || mode === 'supplier-buffered' || mode.startsWith('event-'),
		adsOn = all || mode === 'advertising' || mode === 'advertising-empty';
	const stockMultiplier = mode === 'overstock' ? (hooks.overstock?.store ?? 6) : 3;
	const kioskStockMultiplier = mode === 'overstock' ? (hooks.overstock?.kiosk ?? 2) : 2;
	const configured = new Set<string>();
	while (game.day <= upto && game.status !== 'bankrupt') {
		if (game.status === 'complete') {
			if (upto <= 365) break;
			send({ kind: 'continue-free-play' });
		}
		const none = mode === 'idle' || mode === 'advertising-empty';
		const develop = () => {
			for (const [kind, id] of [
				['upgrade', 1],
				['open', 2],
			] as const) {
				const q = g.developmentQuote(game, kind, id);
				if (
					!q.error &&
					(mode === 'early-expand' || passive || g.availableBusiness(game) - q.costCents >= 70_000)
				)
					send({ kind }, id);
			}
		};
		if (!none && (!passive || passiveAuto)) develop();
		const previous = game.reports.at(-1);
		for (const outlet of game.outlets) {
			const terms = g.gameEconomy(game);
			const products = terms.outlets[outlet.type].products;
			if (mode === 'early-expand' && outlet.id === 2 && game.day < 90) continue;
			if (
				(game.stage === 'chain' || mode === 'advertising-empty') &&
				adsOn &&
				!g.activeAd(game, outlet.id) &&
				g.availableBusiness(game) >= 100_000
			)
				send({ kind: 'advertise', offerId: 'combined', replaceCampaignId: null }, outlet.id);
			if (none) continue;
			const focus =
				mode === 'selective'
					? new Set(
							products
								.toSorted((a, b) => b.baseDemand * b.marketCents - a.baseDemand * a.marketCents)
								.slice(0, 14)
								.map((p) => p.id)
						)
					: null;
			const lines: g.Line[] = [];
			let budget = g.availableBusiness(game),
				room = outlet.capacity - outlet.stock.reduce((t, r) => t + r.quantity, 0);
			for (const [idx, p] of products.entries()) {
				const row = outlet.stock[idx];
				assert(row);
				const key = String(outlet.id) + ':' + p.id;
				const wasSet = configured.has(key);
				const unprofitable =
					mode === 'loss' ||
					(mode === 'early-recovery' && game.day <= 8) ||
					(mode === 'late-recovery' && game.day <= 14);
				let price = unprofitable
					? Math.max(1, Math.floor(p.costCents * 0.5))
					: mode === 'market'
						? p.marketCents
						: Math.round(
								(passive || (focus && !focus.has(p.id))
									? p.marketCents
									: g.marketReferenceCents(game, outlet.type, p)) +
									p.costCents * markup
							);
				if (!wasSet && mode.includes('-best-')) price = frozenPrice(game, outlet.type, p);
				if (mode === 'wrong-price' || (mode === 'recovery' && game.day <= 21))
					price = p.marketCents * 3;
				if (mode === 'smart' && previous) {
					// Choose and adjust margins from actual past shortage, not future draws.
					const s = previous.outlets?.find((s) => s.outletId === outlet.id) ?? previous;
					price = Math.round(
						g.marketReferenceCents(game, outlet.type, p) +
							p.costCents * (s.unmet > s.demand * 0.08 ? 0.65 : 0.45)
					);
				}
				if ((!passive || !wasSet) && price !== row.retailCents)
					send({ kind: 'price', productId: p.id, retailCents: price }, outlet.id);
				if (contract && outlet.type === 'store' && idx === 0) {
					const expectedDailyDemand =
						((p.baseDemand * terms.outlets.store.traffic) / terms.outlets.kiosk.traffic) *
						g.attraction(price, g.marketReferenceCents(game, outlet.type, p)) *
						(adsOn ? 1.6 : 1);
					const quantity = mode.startsWith('event-')
						? Math.max(5, Math.floor(2 * expectedDailyDemand))
						: mode === 'supplier-buffered'
							? Math.max(25, Math.ceil(3 * expectedDailyDemand))
							: 75;
					if (!wasSet) send({ kind: 'supply-contract', productId: p.id, quantity }, outlet.id);
					configured.add(key);
					const delay = previous?.environment?.some(
						(x) => x.outletId === outlet.id && x.event === 'delivery-delay'
					);
					// A prudent policy covers only a confirmed shortage. The adverse policy replaces
					// a pending contract, resets its next delivery, and buys no substitute.
					const existing = game.contracts?.find(
						(x) => x.outletId === outlet.id && x.productId === p.id
					);
					if (mode === 'event-bad' && delay && existing) {
						send({ kind: 'cancel-supply', productId: p.id }, outlet.id);
						// Keep the previously agreed quantity so only the delivery date changes.
						send(
							{ kind: 'supply-contract', productId: p.id, quantity: existing.quantity },
							outlet.id
						);
					}
					const due = existing?.nextDay;
					const buffer =
						mode === 'supplier-buffered' &&
						due !== game.day &&
						row.quantity < 2 * expectedDailyDemand;
					const shortage =
						mode === 'event-good'
							? row.quantity < expectedDailyDemand
							: all && row.quantity < p.baseDemand;
					if (!buffer && !(delay && shortage)) continue;
				}
				const target = Math.ceil(
					p.baseDemand *
						(passive
							? (hooks.stock ?? (mode.includes('-best-') ? 3 : 2))
							: outlet.type === 'kiosk'
								? kioskStockMultiplier
								: stockMultiplier)
				);
				if (passive || responsive || (all && game.stage === 'chain' && idx >= 2 && idx <= 5)) {
					if (!wasSet) {
						const bad = mode.includes('-bad');
						send(
							{
								kind: 'rule',
								productId: p.id,
								quantity: bad ? outlet.capacity : target,
								threshold: bad ? 1 : target,
								enabled: true,
								maxUnitCents: p.costCents,
								maxBudgetCents: null,
								mode: adapt || all ? 'adaptive' : 'fixed',
								coverageDays: bad ? 1 : (hooks.cover ?? (responsive ? 4 : 3)),
							},
							outlet.id
						);
						configured.add(key);
					}
					continue;
				}
				configured.add(key);
				const qty = Math.min(room, target - row.quantity, Math.floor(budget / p.costCents));
				if (qty > 0) {
					lines.push({ productId: p.id, unitCents: p.costCents, quantity: qty });
					room -= qty;
					budget -= qty * p.costCents;
				}
			}
			if (lines.length) send({ kind: 'buy', lines }, outlet.id);
		}
		if (mode === 'withdraw' && game.day % 7 === 0) {
			const amount = g.withdrawalLimit(game);
			if (amount > 0) send({ kind: 'withdraw', amountCents: amount });
		}
		send({ kind: 'advance', day: game.day });
	}
	const wac = game.outlets.flatMap((o) => o.stock).reduce((s, r) => s + r.totalCostCents, 0),
		profit = Number(g.confirmedProfit(game));
	assert.equal(game.businessCents + wac + game.personalCents, game.start.capitalCents + profit);
	assert.equal(ads, game.marketingCents);
	return {
		game,
		entries,
		metrics: {
			mode,
			profile,
			seed,
			result: game.campaign?.result ?? game.status,
			capital: game.businessCents + wac,
			cash: game.businessCents,
			inventory: wac,
			profit,
			personal: game.personalCents,
			upgrade: timeline.upgrade,
			open: timeline.open,
			manual: entries.length - noDays,
			days: noDays,
			commandCount: entries.length,
			ads,
			supply,
			auto,
			eventCount,
			cashLoss,
			stockLoss,
			rents,
			wholesaleSavings,
		},
	};
}
type Metrics = ReturnType<typeof play>['metrics'];
type Metric =
	| 'capital'
	| 'cash'
	| 'inventory'
	| 'profit'
	| 'personal'
	| 'upgrade'
	| 'open'
	| 'manual'
	| 'days'
	| 'ads'
	| 'supply'
	| 'auto'
	| 'eventCount'
	| 'cashLoss'
	| 'stockLoss'
	| 'rents'
	| 'wholesaleSavings';
const keys: Metric[] = [
	'capital',
	'cash',
	'inventory',
	'profit',
	'personal',
	'upgrade',
	'open',
	'manual',
	'days',
	'ads',
	'supply',
	'auto',
	'eventCount',
	'cashLoss',
	'stockLoss',
	'rents',
	'wholesaleSavings',
];
function bounds(values: number[]) {
	const sorted = values.toSorted((a, b) => a - b);
	if (!sorted.length) return null;
	const min = sorted[0],
		left = sorted[Math.floor((sorted.length - 1) / 2)],
		right = sorted[Math.floor(sorted.length / 2)],
		max = sorted.at(-1);
	assert(min !== undefined && left !== undefined && right !== undefined && max !== undefined);
	return { min, median: (left + right) / 2, max };
}
function summarize(runs: Metrics[]) {
	const first = runs[0];
	assert(first);
	const wins = runs.filter((x) => x.result === 'won').length;
	return {
		name: first.mode,
		profile: first.profile,
		n: runs.length,
		wins,
		lost: runs.filter((x) => x.result === 'lost').length,
		bankrupt: runs.filter((x) => x.result === 'bankrupt').length,
		winRate: wins / runs.length,
		...Object.fromEntries(
			keys.map((key) => [key, bounds(runs.map((r) => r[key]).filter((v) => v !== null))])
		),
	};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const profileValue = Number(process.argv[2] ?? g.currentEconomyVersion);
	assert(g.isEconomyVersion(profileValue));
	const count = Number(process.argv[3] ?? 12),
		start = Number(process.argv[4] ?? 1);
	assert(Number.isInteger(count) && count > 0 && Number.isInteger(start) && start > 0);
	const results = new Map<Strategy, Metrics[]>();
	for (const name of strategies) {
		if (
			!g.hasEnvironmentEconomy(profileValue) &&
			(name.startsWith('advertising') || name === 'combined' || name.startsWith('event-'))
		)
			continue;
		const runs = Array.from(
			{ length: count },
			(_, i) => play(start + i, name, 0.5, 365, profileValue).metrics
		);
		results.set(name, runs);
		console.log(
			JSON.stringify({
				...summarize(runs),
				firstSeed: start,
				...(process.argv.includes('--raw') ? { runs } : {}),
			})
		);
	}
	for (const [treatment, control] of [
		['advertising', 'careful'],
		['advertising-empty', 'idle'],
		['supplier', 'careful'],
		['supplier-buffered', 'careful'],
		['combined', 'advertising'],
		['event-good', 'event-control'],
		['event-bad', 'event-control'],
		['recovery', 'wrong-price'],
		['early-recovery', 'loss'],
		['late-recovery', 'loss'],
		['withdraw', 'careful'],
	] as const) {
		const a = results.get(treatment),
			b = results.get(control);
		if (!a || !b) continue;
		const differences = (key: Metric) =>
			a.map((run, i) => {
				const other = b[i];
				assert(other?.seed === run.seed);
				return (run[key] ?? 0) - (other[key] ?? 0);
			});
		console.log(
			JSON.stringify({
				treatment,
				control,
				capitalDeltaCents: bounds(differences('capital')),
				profitDeltaCents: bounds(differences('profit')),
				personalDeltaCents: bounds(differences('personal')),
				marketingCostCents: bounds(differences('ads')),
			})
		);
	}
}
