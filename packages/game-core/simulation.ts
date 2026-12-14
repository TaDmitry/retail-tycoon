import { catalog } from './catalog.ts';
import { profit, safe } from './finance.ts';
import { isNatural, issueStock, KIOSK_CAPACITY } from './inventory.ts';
import type { Game } from './state.ts';

export interface Report {
	day: number;
	visitors: number;
	buyers: number;
	purchases: number;
	demand: number;
	sold: number;
	unmet: number;
	revenueCents: number;
	costCents: number;
	grossCents: number;
	cashCents: number;
	endingUnits: number;
}
export interface Observation {
	visitors: number;
	buyers: number;
	demand: number[];
}
export interface DayEffect {
	kind: 'advance';
	report: Report;
	// Includes unmet demand even for products with no sale.
	lines: [productId: string, demand: number, sold: number, unitCents: number, costCents: number][];
}
const BASE_TRAFFIC = 80;
const MIN_VISITORS = BASE_TRAFFIC - 12;
const MAX_VISITORS = BASE_TRAFFIC + 12;
function stream(key: string) {
	// FNV-1a followed by Mulberry32. All integer operations use 32-bit words.
	let state = 2166136261;
	for (const char of key) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let x = Math.imul(state ^ (state >>> 15), state | 1);
		x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
		return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
	};
}
export function attraction(price: number, market: number) {
	return Math.max(0, Math.min(2, 2 - price / market));
}
export function observe(game: Game): Observation {
	const key = [game.seed, game.day, game.outlet.id].join('/') + '/';
	const visitors =
		MIN_VISITORS + Math.floor(stream(key + 'visitors')() * (MAX_VISITORS - MIN_VISITORS + 1));
	const customers = new Set<number>();
	const demand = game.outlet.stock.map((row, index) => {
		const item = catalog[index];
		if (item?.id !== row.productId) throw new RangeError('Missing product');
		const draw = stream(key + item.id);
		const chance = (item.baseDemand / BASE_TRAFFIC) * attraction(row.retailCents, item.marketCents);
		let requested = 0;
		for (let visitor = 0; visitor < visitors; visitor++) {
			if (draw() < chance) {
				requested++;
				// A visitor can buy multiple products but only receives one receipt.
				if (requested <= row.quantity) customers.add(visitor);
			}
		}
		return requested;
	});
	return { visitors, buyers: customers.size, demand };
}

export function settle(game: Game, observation: Observation) {
	const { visitors, buyers, demand } = observation;
	if (
		!isNatural(visitors) ||
		visitors < MIN_VISITORS ||
		visitors > MAX_VISITORS ||
		!isNatural(buyers) ||
		buyers > visitors ||
		demand.length !== game.outlet.stock.length
	)
		throw new RangeError('Invalid traffic');
	const lines: DayEffect['lines'] = [];
	let sold = 0,
		total = 0,
		revenue = 0n,
		cost = 0n,
		endingUnits = 0;
	const stock = game.outlet.stock.map((row, index) => {
		const requested = demand[index];
		if (!isNatural(requested) || requested > visitors) throw new RangeError('Invalid demand');
		const quantity = Math.min(row.quantity, requested);
		if (quantity > buyers) throw new RangeError('Invalid receipts');
		const { remaining, issuedCents } = quantity
			? issueStock(row, quantity)
			: { remaining: row, issuedCents: 0 };
		lines.push([row.productId, requested, quantity, row.retailCents, issuedCents]);
		total += requested;
		sold += quantity;
		revenue += BigInt(row.retailCents) * BigInt(quantity);
		cost += BigInt(issuedCents);
		endingUnits += remaining.quantity;
		return { ...row, ...remaining };
	});
	if (buyers > sold) throw new RangeError('Invalid buyers');
	const revenueCents = safe(revenue),
		costCents = safe(cost);
	const report: Report = {
		day: game.day,
		visitors,
		buyers,
		purchases: buyers,
		demand: total,
		sold,
		unmet: total - sold,
		revenueCents,
		costCents,
		grossCents: profit(revenueCents, costCents).grossCents,
		cashCents: revenueCents,
		endingUnits,
	};
	const effect: DayEffect = { kind: 'advance', report, lines };
	const result: Game = {
		...game,
		outlet: { ...game.outlet, stock },
		businessCents: safe(BigInt(game.businessCents) + revenue),
		day: Math.min(game.day + 1, game.start.campaignDays),
		status: game.day === game.start.campaignDays ? 'complete' : 'active',
		reports: [...game.reports, report],
	};
	return { game: result, effect };
}

export function validReports(reports: unknown): reports is Report[] {
	if (!Array.isArray(reports) || reports.length > 365) return false;
	let revenue = 0n,
		cost = 0n;
	for (const [index, item] of (reports as unknown[]).entries()) {
		if (typeof item !== 'object' || !item || Array.isArray(item) || Object.keys(item).length !== 12)
			return false;
		const r = item as Report;
		if (
			r.day !== index + 1 ||
			!isNatural(r.visitors) ||
			r.visitors < MIN_VISITORS ||
			r.visitors > MAX_VISITORS ||
			!isNatural(r.buyers) ||
			r.buyers > r.visitors ||
			r.purchases !== r.buyers ||
			!isNatural(r.sold) ||
			r.sold < r.buyers ||
			r.sold > r.buyers * catalog.length ||
			!isNatural(r.demand) ||
			r.demand > r.visitors * catalog.length ||
			r.demand < r.sold ||
			r.unmet !== r.demand - r.sold ||
			!isNatural(r.endingUnits) ||
			r.endingUnits + r.sold > KIOSK_CAPACITY ||
			!isNatural(r.revenueCents) ||
			r.revenueCents < r.sold ||
			r.cashCents !== r.revenueCents ||
			!isNatural(r.costCents) ||
			r.grossCents !== r.revenueCents - r.costCents ||
			(!r.sold && (r.revenueCents || r.costCents))
		)
			return false;
		revenue += BigInt(r.revenueCents);
		cost += BigInt(r.costCents);
	}
	return revenue <= BigInt(Number.MAX_SAFE_INTEGER) && cost <= BigInt(Number.MAX_SAFE_INTEGER);
}
