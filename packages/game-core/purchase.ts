import { gameEconomy } from './economy.ts';
import { availableBusiness, safe } from './finance.ts';
import { isNatural, type Outlet, receiveStock, type Stock } from './inventory.ts';
import type { Game, TradingOutlet } from './state.ts';

export interface Line {
	productId: string;
	quantity: number;
	unitCents: number;
}

export function lineCost({ quantity, unitCents }: Line) {
	return BigInt(quantity) * BigInt(unitCents);
}

export function freeSpace(outlet: Outlet) {
	return outlet.capacity - outlet.stock.reduce((sum, row) => sum + row.quantity, 0);
}
export function quote(
	game: Game,
	lines: readonly Line[],
	historical = false,
	outlet = game.outlets[0]
) {
	if (!lines.length) return 'quantityError';
	const products = new Set<string>();
	let total = 0n,
		quantity = 0n;
	for (const line of lines) {
		const product = gameEconomy(game).catalog.find((p) => p.id === line.productId);
		if (
			!product ||
			!outlet.stock.some((row) => row.productId === line.productId) ||
			products.has(line.productId)
		)
			return 'product';
		products.add(line.productId);
		if (!isNatural(line.quantity) || !line.quantity) return 'quantityError';
		if (
			!isNatural(line.unitCents) ||
			!line.unitCents ||
			(!historical && line.unitCents !== product.costCents)
		)
			return 'quote';
		total += lineCost(line);
		quantity += BigInt(line.quantity);
	}
	if (quantity > BigInt(freeSpace(outlet))) return 'capacity';
	if (total > BigInt(game.businessCents)) return 'funds';
	if (game.revision >= game.rentFromRevision && total > BigInt(availableBusiness(game)))
		return 'reserve';
	return { quantity: safe(quantity), totalCents: safe(total) };
}
export function withStock(game: Game, outlet: TradingOutlet, stock: Stock[]): Game['outlets'] {
	const [first, ...others] = game.outlets;
	const update = (existing: TradingOutlet) =>
		existing.id === outlet.id ? { ...existing, stock } : existing;
	return [update(first), ...others.map(update)];
}
export function purchase(game: Game, outlet: TradingOutlet, lines: Line[], historical: boolean) {
	const order = quote(game, lines, historical, outlet);
	if (typeof order === 'string') return { error: order } as const;
	const stock = outlet.stock.map((row) => {
		const line = lines.find((item) => item.productId === row.productId);
		return line ? { ...row, ...receiveStock(row, line.quantity, line.unitCents) } : row;
	});
	return {
		game: {
			...game,
			businessCents: game.businessCents - order.totalCents,
			outlets: withStock(game, outlet, stock),
		},
		effect: {
			kind: 'buy' as const,
			cashCents: -order.totalCents,
			stockCents: order.totalCents,
			quantity: order.quantity,
		},
	};
}
