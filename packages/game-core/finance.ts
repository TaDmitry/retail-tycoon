import { economy, type EconomyVersion, legacyEconomyVersion } from './economy.ts';
import type { Stock } from './inventory.ts';
import type { Game } from './state.ts';

export function safe(value: bigint) {
	const number = Number(value);
	if (!Number.isSafeInteger(number)) throw new RangeError('Unsafe amount');
	return number;
}

export function capital(businessCents: number, stock: readonly Stock[]) {
	return safe(
		stock.reduce((total, row) => total + BigInt(row.totalCostCents), BigInt(businessCents))
	);
}

export function profit(revenueCents: number, costCents: number, operatingCents = 0) {
	const grossCents = safe(BigInt(revenueCents) - BigInt(costCents));
	return { grossCents, netCents: safe(BigInt(grossCents) - BigInt(operatingCents)) };
}

export const RENT_CENTS = economy(legacyEconomyVersion).outlets.kiosk.rent;
export const RENT_PERIOD = economy(legacyEconomyVersion).rentPeriod;
export interface RentTerms {
	amountCents: number;
	period: number;
	firstDay: number;
	nextDay: number;
}
export interface RentPayment {
	amountCents: number;
	balanceCents: number;
	status: 'paid' | 'unpaid';
}
export function rentTerms(day: number, version: EconomyVersion = legacyEconomyVersion): RentTerms {
	const { rentPeriod: period, outlets } = economy(version);
	const due = Math.ceil(day / period) * period;
	return { amountCents: outlets.kiosk.rent, period, firstDay: due, nextDay: due };
}
export function campaignRentDay(
	game: Pick<Game, 'start' | 'status' | 'freePlay'>,
	rent: RentTerms
) {
	return game.status === 'active' && (game.freePlay || rent.nextDay <= game.start.campaignDays)
		? rent.nextDay
		: null;
}

export function reservedRent(game: Pick<Game, 'outlets' | 'start' | 'status' | 'freePlay'>) {
	return game.outlets.reduce(
		(total, { rent }) => total + (campaignRentDay(game, rent) === null ? 0 : rent.amountCents),
		0
	);
}
export function availableBusiness(game: Game) {
	return Math.max(0, game.businessCents - reservedRent(game));
}
export function confirmedProfit(game: Game) {
	return game.reports.reduce(
		(sum, row) => sum + BigInt(row.netCents ?? row.grossCents),
		-BigInt(game.expansionCents) - BigInt(game.marketingCents)
	);
}

export function withdrawalLimit(game: Game) {
	if (game.status !== 'active') return 0;
	const withdrawn =
		BigInt(game.personalCents) - BigInt(game.opening?.personalCents ?? game.start.personalCents);
	const available = BigInt(availableBusiness(game));
	const earned = confirmedProfit(game) - withdrawn;
	return earned <= 0n ? 0 : Number(earned > available ? available : earned);
}
