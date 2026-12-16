import { economy, type EconomyVersion, legacyEconomyVersion, maxGameDay } from './economy.ts';
import { safe } from './finance.ts';
import { isNatural, type Outlet, type OutletType } from './inventory.ts';
import type { DayEffect } from './simulation.ts';
import type { Game } from './state.ts';
import { record } from './validation.ts';

export const forecastScale = 10_000;
export const forecastAlpha = 0.2;
export const coverageDefault = 3;
export const coverageMax = 7;
const scale = BigInt(forecastScale);
export interface ForecastBasis {
	kioskTraffic: number;
	storeTraffic: number;
	products: Record<string, number>;
}
export interface ForecastLast {
	day: number;
	previousScaled: number;
	demand: number;
	sold: number;
}
export interface ForecastProduct {
	productId: string;
	initialScaled: number;
	forecastScaled: number;
	count: number;
	last: ForecastLast | null;
}
export interface ForecastOutlet {
	outletId: number;
	outletType: OutletType;
	epoch: number;
	startedDay: number;
	products: ForecastProduct[];
}
export interface ForecastEpoch {
	outletId: number;
	outletType: OutletType;
	epoch: number;
	startedDay: number;
	initialScaled: number[];
}
export interface ForecastStart {
	basis: ForecastBasis;
	epochs: ForecastEpoch[];
}
export interface ForecastDay {
	outletId: number;
	outletType: OutletType;
	epoch: number;
	updates: [previousScaled: number, nextScaled: number][];
}
export type DemandSignal =
	{ kind: 'observed'; demand: number } | { kind: 'closed' } | { kind: 'missing' };

export function nextForecast(
	previousScaled: number,
	signal: DemandSignal,
	version: EconomyVersion = legacyEconomyVersion
) {
	if (!isNatural(previousScaled)) throw new RangeError('Invalid previous forecast');
	if (signal.kind === 'closed' || signal.kind === 'missing') return previousScaled;
	if (!isNatural(signal.demand)) throw new RangeError('Invalid potential demand');
	const next = safe((4n * BigInt(previousScaled) + scale * BigInt(signal.demand) + 2n) / 5n);
	return signal.demand === 0 && next <= economy(version).emaZeroCutoff ? 0 : next;
}

export function forecastOrder(forecastScaled: number, coverageDays: number, stock: number) {
	if (!isNatural(forecastScaled) || !isNatural(stock) || !validCoverage(coverageDays))
		throw new RangeError('Invalid forecast order');
	const targetStock = safe((BigInt(forecastScaled) * BigInt(coverageDays) + scale - 1n) / scale);
	return { targetStock, quantity: Math.max(0, targetStock - stock) };
}

export function validCoverage(value: unknown): value is number {
	return isNatural(value) && value >= 1 && value <= coverageMax;
}

export function currentForecastBasis(
	version: EconomyVersion = legacyEconomyVersion
): ForecastBasis {
	const { outlets: outletRules, catalog } = economy(version);
	return {
		kioskTraffic: outletRules.kiosk.traffic,
		storeTraffic: outletRules.store.traffic,
		products: Object.fromEntries(catalog.map((product) => [product.id, product.baseDemand])),
	};
}

export function validForecastBasis(
	value: unknown,
	version: EconomyVersion = legacyEconomyVersion
): value is ForecastBasis {
	const { catalog } = economy(version);
	return (
		record(value) &&
		Object.keys(value).length === 3 &&
		isNatural(value.kioskTraffic) &&
		value.kioskTraffic > 0 &&
		value.kioskTraffic <= 1000 &&
		isNatural(value.storeTraffic) &&
		value.storeTraffic > 0 &&
		value.storeTraffic <= 1000 &&
		record(value.products) &&
		Object.keys(value.products).length === catalog.length &&
		catalog.every(({ id }) => {
			const base = value.products as Record<string, unknown>;
			return isNatural(base[id]) && base[id] <= 1000;
		})
	);
}

export function initialForecast(basis: ForecastBasis, outletType: OutletType, productId: string) {
	const base = basis.products[productId];
	if (base === undefined) throw new RangeError('Missing forecast basis');
	const traffic = outletType === 'kiosk' ? basis.kioskTraffic : basis.storeTraffic;
	const denominator = BigInt(basis.kioskTraffic);
	return safe((BigInt(base) * BigInt(traffic) * scale + denominator / 2n) / denominator);
}

export function beginEpoch(
	basis: ForecastBasis,
	outlet: Outlet,
	revision: number,
	day: number
): ForecastOutlet {
	return {
		outletId: outlet.id,
		outletType: outlet.type,
		epoch: revision,
		startedDay: day,
		products: outlet.stock.map(({ productId }) => {
			const initialScaled = initialForecast(basis, outlet.type, productId);
			return { productId, initialScaled, forecastScaled: initialScaled, count: 0, last: null };
		}),
	};
}

export function epochSummary(outlet: ForecastOutlet): ForecastEpoch {
	const { products, ...epoch } = outlet;
	return { ...epoch, initialScaled: products.map((product) => product.initialScaled) };
}

export function activateForecasts(game: Game): Game {
	return game.revision === game.adaptFromRevision && !game.forecasts.length
		? {
				...game,
				forecasts: game.outlets.map((outlet) =>
					beginEpoch(game.forecastBasis, outlet, game.revision, game.day)
				),
			}
		: game;
}

export function renewForecasts(game: Game, outlet: Outlet) {
	const current = beginEpoch(
		game.forecastBasis,
		outlet,
		safe(BigInt(game.revision) + 1n),
		game.day
	);
	return {
		forecasts: [...game.forecasts.filter((item) => item.outletId !== outlet.id), current].sort(
			(a, b) => a.outletId - b.outletId
		),
		forecastEpoch: epochSummary(current),
	};
}

export function recordDemand(
	outlet: ForecastOutlet,
	day: number,
	lines: DayEffect['lines'],
	version: EconomyVersion = legacyEconomyVersion
) {
	// Store demand and sales only in lines for history. Comparison evidence is the prior and
	// returned EMA value, in the same product order as lines.
	if (lines.length !== outlet.products.length) throw new RangeError('Missing demand lines');
	const updates: ForecastDay['updates'] = [];
	const products = outlet.products.map((previous, index) => {
		const line = lines[index];
		if (line?.[0] !== previous.productId) throw new RangeError('Unexpected demand product');
		const [, demand, sold] = line;
		const previousScaled = previous.forecastScaled;
		const forecastScaled = nextForecast(previousScaled, { kind: 'observed', demand }, version);
		updates.push([previousScaled, forecastScaled]);
		return {
			...previous,
			forecastScaled,
			count: previous.count + 1,
			last: { day, previousScaled, demand, sold },
		};
	});
	const effect: ForecastDay = {
		outletId: outlet.outletId,
		outletType: outlet.outletType,
		epoch: outlet.epoch,
		updates,
	};
	return { outlet: { ...outlet, products }, effect };
}

function validLast(value: unknown): value is ForecastLast | null {
	return (
		value === null ||
		(record(value) &&
			Object.keys(value).length === 4 &&
			isNatural(value.day) &&
			value.day > 0 &&
			value.day <= maxGameDay &&
			isNatural(value.previousScaled) &&
			isNatural(value.demand) &&
			value.demand <= 1000 &&
			isNatural(value.sold) &&
			value.sold <= value.demand)
	);
}

export function validForecasts(
	value: unknown,
	game: Game,
	verify: boolean
): value is ForecastOutlet[] {
	return (
		Array.isArray(value) &&
		value.length === game.outlets.length &&
		(value as unknown[]).every((entry, index) => {
			const outlet = game.outlets[index];
			if (
				!outlet ||
				!record(entry) ||
				Object.keys(entry).length !== 5 ||
				entry.outletId !== outlet.id ||
				entry.outletType !== outlet.type ||
				!isNatural(entry.epoch) ||
				!isNatural(entry.startedDay) ||
				!Array.isArray(entry.products) ||
				entry.products.length !== outlet.stock.length
			)
				return false;
			if (
				verify &&
				(entry.epoch < game.adaptFromRevision ||
					entry.epoch > game.revision ||
					entry.startedDay < outlet.openedDay ||
					entry.startedDay > game.day)
			)
				return false;
			return (entry.products as unknown[]).every((product, position) => {
				if (
					!record(product) ||
					Object.keys(product).length !== 5 ||
					typeof product.productId !== 'string' ||
					product.productId !== outlet.stock[position]?.productId ||
					!isNatural(product.initialScaled) ||
					!isNatural(product.forecastScaled) ||
					!isNatural(product.count) ||
					product.count > maxGameDay ||
					!validLast(product.last)
				)
					return false;
				if (!verify) return true;
				return (
					product.initialScaled ===
						initialForecast(game.forecastBasis, outlet.type, product.productId) &&
					(product.last === null
						? product.count === 0 && product.forecastScaled === product.initialScaled
						: product.count > 0 &&
							product.last.day <= game.day &&
							product.forecastScaled ===
								nextForecast(
									product.last.previousScaled,
									{
										kind: 'observed',
										demand: product.last.demand,
									},
									game.economyVersion
								))
				);
			});
		})
	);
}
