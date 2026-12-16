import {
	type AutomationCheck,
	type AutomationSummary,
	networkSummary,
	outletSummary,
	replenish,
	validSummary,
} from './automation.ts';
import { kioskCatalog } from './catalog.ts';
import { profit, type RentPayment, safe } from './finance.ts';
import { type ForecastDay, recordDemand } from './forecast.ts';
import { isNatural, issueStock, KIOSK_CAPACITY, outletRules } from './inventory.ts';
import type { Game, TradingOutlet } from './state.ts';
import { matches, record } from './validation.ts';

export interface Report {
	automation?: AutomationSummary;
	outlets?: OutletReport[];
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
	rent?: RentPayment;
	operatingCents?: number;
	netCents?: number;
}
export interface OutletReport extends Omit<Report, 'outlets'> {
	outletId: number;
	outletType: TradingOutlet['type'];
	endingStock: [productId: string, quantity: number, costCents: number][];
}
export interface Observation {
	visitors: number;
	buyers: number;
	demand: number[];
}
export interface DayEffect {
	adaptation?: ForecastDay[];
	quotes?: number[];
	automation?: AutomationCheck[];
	kind: 'advance';
	report: Report;
	outlets?: OutletDay[];
	// Includes unmet demand even for products with no sale.
	lines: [productId: string, demand: number, sold: number, unitCents: number, costCents: number][];
}
export interface OutletDay {
	report: OutletReport;
	lines: DayEffect['lines'];
}
const BASE_TRAFFIC = outletRules.kiosk.traffic;
const MIN_VISITORS = BASE_TRAFFIC - outletRules.kiosk.variation;
const MAX_VISITORS = BASE_TRAFFIC + outletRules.kiosk.variation;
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
export function observe(game: Game, outlet = game.outlets[0]): Observation {
	const key = [game.seed, game.day, outlet.id].join('/') + '/';
	const { traffic, variation, products } = outletRules[outlet.type];
	const visitors =
		traffic - variation + Math.floor(stream(key + 'visitors')() * (2 * variation + 1));
	const customers = new Set<number>();
	const demand = outlet.stock.map((row) => {
		const item = products.find((product) => product.id === row.productId);
		if (!item) throw new RangeError('Missing product');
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

function sell(day: number, outlet: TradingOutlet, observation: Observation) {
	const { traffic, variation } = outletRules[outlet.type];
	const { visitors, buyers, demand } = observation;
	if (
		!isNatural(visitors) ||
		visitors < traffic - variation ||
		visitors > traffic + variation ||
		!isNatural(buyers) ||
		buyers > visitors ||
		demand.length !== outlet.stock.length
	)
		throw new RangeError('Invalid traffic');
	const lines: DayEffect['lines'] = [];
	let sold = 0,
		total = 0,
		revenue = 0n,
		cost = 0n,
		endingUnits = 0;
	const stock = outlet.stock.map((row, index) => {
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
		day,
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
	return { outlet: { ...outlet, stock }, report, lines };
}

type Observations = ReadonlyMap<number, Observation>;

export function settle(
	initial: Game,
	observations?: Observation | Observations,
	quotes?: readonly number[]
) {
	const { game, checks } = replenish(initial, quotes);
	const modern = game.stage !== 'kiosk';
	const sales = [...game.outlets]
		.sort((a, b) => a.id - b.id)
		.map((outlet) => {
			const observation =
				observations && ('demand' in observations ? observations : observations.get(outlet.id));
			if (observations && !observation) throw new RangeError('Missing outlet observation');
			return sell(game.day, outlet, observation ?? observe(game, outlet));
		});
	let cash = safe(
		sales.reduce((sum, { report }) => sum + BigInt(report.revenueCents), BigInt(game.businessCents))
	);
	let bankrupt = false;
	const outlets: OutletDay[] = [];
	for (const sale of sales) {
		const { outlet, report } = sale;
		const automation = outletSummary(checks, outlet.id);
		if (automation) {
			report.automation = automation;
			report.cashCents -= automation.totalCents;
		}
		const rent = outlet.rent;
		if (game.revision >= game.rentFromRevision && game.day === rent.nextDay) {
			const unpaid = cash < rent.amountCents;
			bankrupt ||= unpaid;
			report.rent = {
				amountCents: rent.amountCents,
				balanceCents: cash,
				status: unpaid ? 'unpaid' : 'paid',
			};
			report.operatingCents = unpaid ? 0 : rent.amountCents;
			report.netCents = profit(
				report.revenueCents,
				report.costCents,
				report.operatingCents
			).netCents;
			report.cashCents -= report.operatingCents;
			cash -= report.operatingCents;
			if (!unpaid) outlet.rent = { ...rent, nextDay: rent.nextDay + rent.period };
		}
		if (modern)
			outlets.push({
				report: {
					...report,
					operatingCents: report.operatingCents ?? 0,
					netCents: report.netCents ?? report.grossCents,
					outletId: outlet.id,
					outletType: outlet.type,
					endingStock: outlet.stock.map(({ productId, quantity, totalCostCents }) => [
						productId,
						quantity,
						totalCostCents,
					]),
				},
				lines: sale.lines,
			});
	}
	const progress =
		game.revision >= game.adaptFromRevision
			? sales.map(({ outlet, lines }) => {
					const forecast = game.forecasts.find((row) => row.outletId === outlet.id);
					if (!forecast) throw new RangeError('Missing forecast epoch');
					return recordDemand(forecast, game.day, lines);
				})
			: null;
	const first = sales[0];
	if (!first) throw new RangeError('Missing outlet');
	const report = modern
		? aggregateReport(
				game.day,
				outlets.map((outlet) => outlet.report)
			)
		: first.report;
	const effect: DayEffect = {
		kind: 'advance',
		...(progress ? { adaptation: progress.map(({ effect }) => effect) } : {}),
		...(checks.length
			? { quotes: checks.map((check) => check.unitCents), automation: checks }
			: {}),
		report,
		lines: modern ? [] : first.lines,
		...(modern ? { outlets } : {}),
	};
	const gameOutlets: Game['outlets'] = [first.outlet, ...sales.slice(1).map((sale) => sale.outlet)];
	const result: Game = {
		...game,
		outlets: gameOutlets,
		forecasts: progress ? progress.map(({ outlet }) => outlet) : game.forecasts,
		businessCents: cash,
		day: bankrupt ? game.day : Math.min(game.day + 1, game.start.campaignDays),
		status: bankrupt ? 'bankrupt' : game.day === game.start.campaignDays ? 'complete' : 'active',
		reports: [...game.reports, report],
	};
	return { game: result, effect };
}

function aggregateReport(day: number, outlets: OutletReport[]): Report {
	const sum = (
		key:
			| 'visitors'
			| 'buyers'
			| 'purchases'
			| 'demand'
			| 'sold'
			| 'unmet'
			| 'revenueCents'
			| 'costCents'
			| 'grossCents'
			| 'cashCents'
			| 'endingUnits'
			| 'operatingCents'
			| 'netCents'
	) => safe(outlets.reduce((total, report) => total + BigInt(report[key] ?? 0), 0n));
	const automation = networkSummary(outlets);
	return {
		day,
		outlets,
		...(automation ? { automation } : {}),
		visitors: sum('visitors'),
		buyers: sum('buyers'),
		purchases: sum('purchases'),
		demand: sum('demand'),
		sold: sum('sold'),
		unmet: sum('unmet'),
		revenueCents: sum('revenueCents'),
		costCents: sum('costCents'),
		grossCents: sum('grossCents'),
		cashCents: sum('cashCents'),
		endingUnits: sum('endingUnits'),
		operatingCents: sum('operatingCents'),
		netCents: sum('netCents'),
	};
}

function validOutletReport(
	value: unknown,
	day: number,
	id: number,
	last: boolean
): value is OutletReport {
	if (
		!record(value) ||
		value.outletId !== id ||
		value.outletType !== 'store' ||
		!Array.isArray(value.endingStock) ||
		value.day !== day ||
		(Object.hasOwn(value, 'automation') &&
			!validSummary(
				value.automation,
				id,
				outletRules.store.products,
				outletRules.store.capacity
			)) ||
		Object.keys(value).length !== (value.rent ? 18 : 17) + (value.automation ? 1 : 0)
	)
		return false;
	const r = value as unknown as OutletReport;
	const rules = outletRules.store;
	const units = (value.endingStock as unknown[]).reduce<number>(
		(sum, row, index) =>
			Array.isArray(row) &&
			row.length === 3 &&
			row[0] === rules.products[index]?.id &&
			isNatural(row[1]) &&
			isNatural(row[2]) &&
			(row[1] !== 0 || row[2] === 0)
				? sum + row[1]
				: NaN,
		0
	);
	const { rent } = r;
	const operating = rent?.status === 'paid' ? rent.amountCents : 0;
	return (
		r.endingStock.length === rules.products.length &&
		units === r.endingUnits &&
		isNatural(r.visitors) &&
		Math.abs(r.visitors - rules.traffic) <= rules.variation &&
		isNatural(r.buyers) &&
		r.buyers <= r.visitors &&
		r.purchases === r.buyers &&
		isNatural(r.sold) &&
		r.sold >= r.buyers &&
		r.sold <= r.buyers * rules.products.length &&
		isNatural(r.demand) &&
		r.demand >= r.sold &&
		r.demand <= r.visitors * rules.products.length &&
		r.unmet === r.demand - r.sold &&
		units + r.sold <= rules.capacity &&
		isNatural(r.revenueCents) &&
		r.revenueCents >= r.sold &&
		isNatural(r.costCents) &&
		(r.sold > 0 || (!r.revenueCents && !r.costCents)) &&
		r.grossCents === r.revenueCents - r.costCents &&
		r.operatingCents === operating &&
		r.netCents === r.grossCents - operating &&
		r.cashCents === r.revenueCents - operating - (r.automation?.totalCents ?? 0) &&
		(rent === undefined ||
			(record(rent) &&
				Object.keys(rent).length === 3 &&
				rent.amountCents === rules.rent &&
				isNatural(rent.balanceCents) &&
				rent.status === (rent.balanceCents < rent.amountCents ? 'unpaid' : 'paid') &&
				(last || rent.status === 'paid')))
	);
}

export function validReports(reports: unknown): reports is Report[] {
	return checkReports(reports);
}

// Previously posted reports have already been validated or produced during replay.
export function validNewReport(reports: Report[]) {
	return checkReports(reports, reports.length - 1);
}

function checkReports(reports: unknown, from = 0): reports is Report[] {
	if (!Array.isArray(reports) || reports.length > 365) return false;
	let revenue = 0n,
		cost = 0n;
	for (const [index, item] of (reports as unknown[]).entries()) {
		if (typeof item !== 'object' || !item || Array.isArray(item)) return false;
		const r = item as Report;
		if (index < from) {
			revenue += BigInt(r.revenueCents);
			cost += BigInt(r.costCents);
			continue;
		}
		if (Object.hasOwn(r, 'outlets')) {
			const outlets = r.outlets;
			if (
				!Array.isArray(outlets) ||
				outlets.length < 1 ||
				outlets.length > 2 ||
				!outlets.every((outlet, i) =>
					validOutletReport(outlet, index + 1, i + 1, index === reports.length - 1)
				)
			)
				return false;
			try {
				if (!matches(r, aggregateReport(index + 1, outlets))) return false;
			} catch {
				return false;
			}
			revenue += BigInt(r.revenueCents);
			cost += BigInt(r.costCents);
			continue;
		}
		const rent = r.rent;
		if (
			Object.hasOwn(r, 'automation') &&
			!validSummary(r.automation, 1, kioskCatalog, KIOSK_CAPACITY)
		)
			return false;
		if (Object.keys(item).length !== (rent ? 15 : 12) + (r.automation ? 1 : 0)) return false;
		if (importedRentInvalid(r, index === reports.length - 1)) return false;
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
			r.sold > r.buyers * kioskCatalog.length ||
			!isNatural(r.demand) ||
			r.demand > r.visitors * kioskCatalog.length ||
			r.demand < r.sold ||
			r.unmet !== r.demand - r.sold ||
			!isNatural(r.endingUnits) ||
			r.endingUnits + r.sold > KIOSK_CAPACITY ||
			!isNatural(r.revenueCents) ||
			r.revenueCents < r.sold ||
			r.cashCents !== r.revenueCents - (r.operatingCents ?? 0) - (r.automation?.totalCents ?? 0) ||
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

function importedRentInvalid(report: Report, last: boolean) {
	const rent = report.rent;
	if (!rent)
		return (
			Object.hasOwn(report, 'rent') ||
			Object.hasOwn(report, 'operatingCents') ||
			Object.hasOwn(report, 'netCents')
		);
	const operating = rent.status === 'paid' ? rent.amountCents : 0;
	return (
		typeof rent !== 'object' ||
		Object.keys(rent).length !== 3 ||
		!isNatural(rent.amountCents) ||
		!rent.amountCents ||
		!isNatural(rent.balanceCents) ||
		rent.balanceCents < report.revenueCents ||
		rent.status !== (rent.balanceCents < rent.amountCents ? 'unpaid' : 'paid') ||
		report.operatingCents !== operating ||
		(!last && rent.status === 'unpaid') ||
		report.netCents !== report.grossCents - operating
	);
}
