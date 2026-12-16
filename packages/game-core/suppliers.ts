import type { CategoryId } from './catalog.ts';
import { gameEconomy, maxGameDay } from './economy.ts';
import { safe } from './finance.ts';
import { isNatural } from './inventory.ts';
import { purchase } from './purchase.ts';
import type { Game } from './state.ts';
import { matches, record, uuid } from './validation.ts';

export const supplyOrdinalBase = -81;
export const supplierPrograms = {
	bakery: {
		name: { ru: 'Местная пекарня', en: 'Local Bakery' },
		intervalDays: 3,
		categories: ['bakery'],
	},
	fresh: {
		name: { ru: 'Свежие продукты', en: 'Fresh Foods' },
		intervalDays: 5,
		categories: ['dairy', 'meat'],
	},
	pantry: {
		name: { ru: 'Оптовый склад', en: 'Wholesale Depot' },
		intervalDays: 7,
		categories: ['pantry', 'drinks', 'sweets'],
	},
	home: {
		name: { ru: 'Товары для дома', en: 'Home Goods' },
		intervalDays: 14,
		categories: ['household'],
	},
} as const satisfies Record<
	string,
	{ name: Record<'ru' | 'en', string>; intervalDays: number; categories: readonly CategoryId[] }
>;
export const supplyTiers = [
	{ minimum: 1, discountPercent: 0 },
	{ minimum: 25, discountPercent: 5 },
	{ minimum: 75, discountPercent: 10 },
] as const;
export type SupplierId = keyof typeof supplierPrograms;
const maxContracts = 40;
const supplierByCategory: Record<CategoryId, SupplierId> = {
	bakery: 'bakery',
	dairy: 'fresh',
	meat: 'fresh',
	pantry: 'pantry',
	drinks: 'pantry',
	sweets: 'pantry',
	household: 'home',
};

export interface SupplierQuote {
	termsVersion: 1;
	supplierId: SupplierId;
	outletId: number;
	productId: string;
	quantity: number;
	baseUnitCents: number;
	unitCents: number;
	totalCents: number;
	discountPercent: number;
	intervalDays: number;
}
export interface SupplyContract extends SupplierQuote {
	contractId: string;
	nextDay: number;
	delayedFromDay?: number;
}
export const deliveryReasons = ['purchased', 'capacity', 'funds', 'reserve', 'delay'] as const;
export type DeliveryReason = (typeof deliveryReasons)[number];
export interface SupplyDelivery extends SupplyContract {
	dueDay: number;
	reason: DeliveryReason;
}

export function quoteSupply(
	game: Game,
	outletId: number,
	productId: string,
	quantity: number
): { quote: SupplierQuote } | { error: 'product' | 'quantityError' } {
	const outlet = game.outlets.find((row) => row.id === outletId);
	const product = gameEconomy(game).outlets[outlet?.type ?? 'kiosk'].products.find(
		(row) => row.id === productId
	);
	if (!outlet || !product) return { error: 'product' as const };
	if (!isNatural(quantity) || !quantity || quantity > outlet.capacity)
		return { error: 'quantityError' as const };
	const supplierId = supplierByCategory[product.category];
	const discountPercent =
		supplyTiers.findLast((tier) => quantity >= tier.minimum)?.discountPercent ?? 0;
	const unitCents = Math.max(
		1,
		safe((BigInt(product.costCents) * BigInt(100 - discountPercent) + 50n) / 100n)
	);
	const quote: SupplierQuote = {
		termsVersion: 1,
		supplierId,
		outletId,
		productId,
		quantity,
		baseUnitCents: product.costCents,
		unitCents,
		totalCents: safe(BigInt(unitCents) * BigInt(quantity)),
		discountPercent,
		intervalDays: supplierPrograms[supplierId].intervalDays,
	};
	return { quote };
}

function order(a: SupplyContract, b: SupplyContract) {
	return (
		a.outletId - b.outletId || (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0)
	);
}
function withContracts(game: Game, contracts: SupplyContract[]): Game {
	const { contracts: old, ...rest } = game;
	return contracts.length ? { ...rest, contracts } : rest;
}

export function contractSupply(
	game: Game,
	contractId: string,
	outletId: number,
	productId: string,
	quantity: number
) {
	const quote = quoteSupply(game, outletId, productId, quantity);
	if ('error' in quote) return quote;
	const contracts = [...(game.contracts ?? [])];
	if (
		contracts.length >= maxContracts ||
		contracts.some((row) => row.outletId === outletId && row.productId === productId)
	)
		return { error: 'supplyExists' as const };
	const nextDay = game.day + quote.quote.intervalDays;
	if (nextDay >= maxGameDay) return { error: 'supplyHorizon' as const };
	const contract: SupplyContract = { ...quote.quote, contractId, nextDay };
	contracts.push(contract);
	return {
		game: withContracts(game, contracts.sort(order)),
		effect: { kind: 'supply-contract' as const, contract },
	};
}

export function cancelSupply(game: Game, outletId: number, productId: string) {
	const contracts = game.contracts ?? [];
	const existing = contracts.find(
		(row) => row.outletId === outletId && row.productId === productId
	);
	if (!existing) return { error: 'supplyMissing' as const };
	const { contractId } = existing;
	return {
		game: withContracts(
			game,
			contracts.filter((row) => row.contractId !== contractId)
		),
		effect: { kind: 'cancel-supply' as const, contractId },
	};
}

export function supplyDeliveries(initial: Game, delayed: ReadonlySet<string> = new Set()) {
	let game = initial;
	const deliveries: SupplyDelivery[] = [];
	const contracts = [...(initial.contracts ?? [])].sort(order);
	for (const [index, contract] of contracts.entries()) {
		if (contract.nextDay < game.day) throw new RangeError('A scheduled delivery was not recorded');
		if (contract.nextDay !== game.day) continue;
		if (delayed.has(contract.contractId) && contract.delayedFromDay === undefined) {
			const next = { ...contract, delayedFromDay: contract.nextDay, nextDay: contract.nextDay + 1 };
			deliveries.push({ ...next, dueDay: contract.nextDay, reason: 'delay' });
			contracts[index] = next;
			continue;
		}
		const outlet = game.outlets.find((row) => row.id === contract.outletId);
		if (!outlet) throw new RangeError('Supply outlet disappeared');
		const { unitCents, productId, quantity } = contract;
		// Its captured quote is validated on configuration, not overwritten with a catalog price.
		const bought = purchase(game, outlet, [{ unitCents, productId, quantity }], true);
		let reason: DeliveryReason;
		if ('error' in bought) {
			if (bought.error !== 'capacity' && bought.error !== 'funds' && bought.error !== 'reserve')
				throw new RangeError('Invalid delivery');
			reason = bought.error;
		} else {
			game = bought.game;
			reason = 'purchased';
		}
		const { delayedFromDay, ...terms } = contract;
		const next = {
			...terms,
			nextDay: (delayedFromDay ?? contract.nextDay) + contract.intervalDays,
		};
		deliveries.push({ ...next, dueDay: contract.nextDay, reason });
		contracts[index] = next;
	}
	return { game: deliveries.length ? withContracts(game, contracts) : game, deliveries };
}

export function validContracts(value: unknown, game: Game): value is SupplyContract[] | undefined {
	if (value === undefined) return true;
	if (!Array.isArray(value) || !value.length || value.length > maxContracts) return false;
	const ids = new Set<string>();
	const pairs = new Set<string>();
	for (const row of value as unknown[]) {
		if (
			!record(row) ||
			typeof row.contractId !== 'string' ||
			!uuid.test(row.contractId) ||
			!isNatural(row.outletId) ||
			typeof row.productId !== 'string' ||
			!isNatural(row.quantity) ||
			!isNatural(row.nextDay) ||
			row.nextDay < game.day ||
			row.nextDay > maxGameDay + 14 ||
			(Object.hasOwn(row, 'delayedFromDay') &&
				(!isNatural(row.delayedFromDay) ||
					!row.delayedFromDay ||
					row.delayedFromDay > game.day ||
					row.nextDay !== row.delayedFromDay + 1))
		)
			return false;
		const details = quoteSupply(game, row.outletId, row.productId, row.quantity);
		if ('error' in details) return false;
		const { contractId } = row;
		const pair = [row.outletId, row.productId].join(':');
		if (
			ids.has(contractId) ||
			pairs.has(pair) ||
			!matches(row, {
				...details.quote,
				contractId,
				nextDay: row.nextDay,
				...(row.delayedFromDay === undefined ? {} : { delayedFromDay: row.delayedFromDay }),
			})
		)
			return false;
		ids.add(contractId);
		pairs.add(pair);
	}
	return true;
}

export function supplySpend(deliveries: SupplyDelivery[], outletId: number) {
	return safe(
		deliveries.reduce(
			(sum, row) =>
				row.outletId === outletId && row.reason === 'purchased'
					? sum + BigInt(row.totalCents)
					: sum,
			0n
		)
	);
}
