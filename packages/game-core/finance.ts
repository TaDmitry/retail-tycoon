import type { Stock } from './inventory.ts';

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
