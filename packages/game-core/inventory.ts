import { economy, type EconomyVersion, legacyEconomyVersion } from './economy.ts';

export interface Valuation {
	quantity: number;
	totalCostCents: number;
}
export interface Stock extends Valuation {
	productId: string;
	retailCents: number;
}
export interface Outlet {
	id: number;
	type: OutletType;
	tenure: 'rented';
	capacity: number;
	stock: Stock[];
}
export type OutletType = 'kiosk' | 'store';
export const outletRules = economy(legacyEconomyVersion).outlets;
export const KIOSK_CAPACITY = outletRules.kiosk.capacity;

export function createOutlet<T extends OutletType = 'kiosk'>(
	id: number,
	type = 'kiosk' as T,
	version: EconomyVersion = legacyEconomyVersion
): Outlet & { type: T } {
	const rules = economy(version).outlets[type];

	return {
		id,
		type,
		tenure: 'rented',
		capacity: rules.capacity,
		stock: rules.products.map((product) => ({
			productId: product.id,
			quantity: 0,
			totalCostCents: 0,
			retailCents: product.marketCents,
		})),
	};
}
export function isNatural(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
export function isValuation(value: Valuation) {
	return (
		isNatural(value.quantity) &&
		isNatural(value.totalCostCents) &&
		(value.quantity > 0 || value.totalCostCents === 0)
	);
}
function checked(value: bigint) {
	if (value > BigInt(Number.MAX_SAFE_INTEGER))
		throw new RangeError('Inventory exceeds safe integer range');
	return Number(value);
}
function requireValuation(value: Valuation) {
	if (!isValuation(value)) throw new RangeError('Invalid inventory valuation');
}
export function receiveStock(
	current: Valuation,
	quantity: number,
	unitCostCents: number
): Valuation {
	requireValuation(current);
	if (!isNatural(quantity) || !quantity || !isNatural(unitCostCents))
		throw new RangeError('Invalid receipt');
	return {
		quantity: checked(BigInt(current.quantity) + BigInt(quantity)),
		totalCostCents: checked(
			BigInt(current.totalCostCents) + BigInt(quantity) * BigInt(unitCostCents)
		),
	};
}
export function issueStock(current: Valuation, quantity: number) {
	requireValuation(current);
	if (!isNatural(quantity) || !quantity || quantity > current.quantity)
		throw new RangeError('Invalid issue');
	const issuedCents = Number(
		(BigInt(current.totalCostCents) * BigInt(quantity)) / BigInt(current.quantity)
	);
	return {
		issuedCents,
		remaining: {
			quantity: current.quantity - quantity,
			totalCostCents: current.totalCostCents - issuedCents,
		},
	};
}
export function averageCostCents(current: Valuation) {
	requireValuation(current);
	if (!current.quantity) return null;
	const count = BigInt(current.quantity);
	// Round the display value to the nearest cent, ties up.
	return Number((BigInt(current.totalCostCents) + count / 2n) / count);
}
