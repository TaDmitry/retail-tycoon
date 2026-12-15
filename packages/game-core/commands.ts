import { catalog } from './catalog.ts';
import { availableBusiness, capital, safe, withdrawalLimit } from './finance.ts';
import { isNatural, receiveStock, type Stock } from './inventory.ts';
import { type DayEffect, type Observation, observe, settle, validReports } from './simulation.ts';
import { type Game, record, uuid } from './state.ts';

export const MAX_PRICE_CENTS = 100_000;
export interface Line {
	productId: string;
	quantity: number;
	unitCents: number;
}
export type Intent =
	| { kind: 'advance'; day: number }
	| { kind: 'buy'; lines: Line[] }
	| { kind: 'price'; productId: string; retailCents: number }
	| { kind: 'withdraw'; amountCents: number };
export type Command = Intent & {
	gameId: string;
	commandId: string;
	revision: number;
	outletId: number | null;
};
export type Effect =
	| DayEffect
	| { kind: 'buy'; cashCents: number; stockCents: number; quantity: number }
	| { kind: 'price'; previousCents: number }
	| { kind: 'withdraw'; amountCents: number };
export const failures = [
	'changed',
	'reuse',
	'inconsistent',
	'capacity',
	'funds',
	'reserve',
	'withdrawAmount',
	'withdrawLimit',
	'product',
	'quantityError',
	'quote',
	'priceError',
	'overflow',
	'finished',
	'bankrupt',
] as const;
export type Failure = (typeof failures)[number];
export type Outcome = { game: Game; effect: Effect } | { error: Failure };

function productKey(id: unknown): id is string {
	return typeof id === 'string' && /^[a-z0-9-]{1,40}$/u.test(id);
}
export function isCommand(value: unknown): value is Command {
	if (
		!record(value) ||
		typeof value.gameId !== 'string' ||
		!uuid.test(value.gameId) ||
		typeof value.commandId !== 'string' ||
		!uuid.test(value.commandId) ||
		!isNatural(value.revision) ||
		!value.revision ||
		(value.kind === 'withdraw' ? value.outletId !== null : !isNatural(value.outletId))
	)
		return false;
	const size = Object.keys(value).length;
	if (value.kind === 'withdraw') return size === 6 && typeof value.amountCents === 'number';
	if (value.kind === 'advance') return size === 6 && isNatural(value.day) && value.day > 0;
	if (value.kind === 'buy')
		return (
			size === 6 &&
			Array.isArray(value.lines) &&
			value.lines.length <= catalog.length &&
			value.lines.every(
				(line: unknown) =>
					record(line) &&
					Object.keys(line).length === 3 &&
					productKey(line.productId) &&
					typeof line.quantity === 'number' &&
					typeof line.unitCents === 'number'
			)
		);
	return (
		value.kind === 'price' &&
		size === 7 &&
		productKey(value.productId) &&
		typeof value.retailCents === 'number'
	);
}
export function freeSpace(game: Game) {
	return game.outlet.capacity - game.outlet.stock.reduce((sum, row) => sum + row.quantity, 0);
}
export function quote(game: Game, lines: readonly Line[], historical = false) {
	if (!lines.length) return 'quantityError';
	const products = new Set<string>();
	let total = 0n,
		quantity = 0n;
	for (const line of lines) {
		const product = catalog.find((p) => p.id === line.productId);
		if (!product || products.has(line.productId)) return 'product';
		products.add(line.productId);
		if (!isNatural(line.quantity) || !line.quantity) return 'quantityError';
		if (
			!isNatural(line.unitCents) ||
			!line.unitCents ||
			(!historical && line.unitCents !== product.costCents)
		)
			return 'quote';
		total += BigInt(line.quantity) * BigInt(line.unitCents);
		quantity += BigInt(line.quantity);
	}
	if (quantity > BigInt(freeSpace(game))) return 'capacity';
	if (total > BigInt(game.businessCents)) return 'funds';
	if (game.revision >= game.rentFromRevision && total > BigInt(availableBusiness(game)))
		return 'reserve';
	return { quantity: safe(quantity), totalCents: safe(total) };
}
function purchase(game: Game, lines: Line[], historical: boolean): Outcome {
	const order = quote(game, lines, historical);
	if (typeof order === 'string') return { error: order };
	const stock = game.outlet.stock.map((row) => {
		const line = lines.find((item) => item.productId === row.productId);
		return line ? { ...row, ...receiveStock(row, line.quantity, line.unitCents) } : row;
	});
	return {
		game: {
			...game,
			businessCents: game.businessCents - order.totalCents,
			outlet: { ...game.outlet, stock },
		},
		effect: {
			kind: 'buy',
			cashCents: -order.totalCents,
			stockCents: order.totalCents,
			quantity: order.quantity,
		},
	};
}

export function priceMetrics(row: Stock, cents: number) {
	if (!row.quantity || !isNatural(cents) || !cents) return null;
	const sales = BigInt(cents) * BigInt(row.quantity),
		cost = BigInt(row.totalCostCents);
	const delta = sales - cost;
	return {
		below: delta < 0n,
		markup: cost ? Number(delta) / Number(cost) : null,
		margin: Number(delta) / Number(sales),
	};
}
function price(game: Game, productId: string, retailCents: number): Outcome {
	if (!isNatural(retailCents) || !retailCents || retailCents > MAX_PRICE_CENTS)
		return { error: 'priceError' };
	const target = game.outlet.stock.find((row) => row.productId === productId);
	if (!target) return { error: 'product' };
	const stock = game.outlet.stock.map((row) => (row === target ? { ...row, retailCents } : row));
	return {
		game: { ...game, outlet: { ...game.outlet, stock } },
		effect: { kind: 'price', previousCents: target.retailCents },
	};
}

function withdraw(game: Game, amountCents: number): Outcome {
	if (!isNatural(amountCents) || !amountCents) return { error: 'withdrawAmount' };
	if (amountCents > game.businessCents) return { error: 'funds' };
	if (amountCents > availableBusiness(game)) return { error: 'reserve' };
	if (amountCents > withdrawalLimit(game)) return { error: 'withdrawLimit' };
	return {
		game: {
			...game,
			businessCents: game.businessCents - amountCents,
			personalCents: safe(BigInt(game.personalCents) + BigInt(amountCents)),
		},
		effect: { kind: 'withdraw', amountCents },
	};
}
export function execute(
	game: Game,
	cmd: Command,
	historical: boolean | Observation = false
): Outcome {
	if (game.id !== cmd.gameId || game.revision !== cmd.revision) return { error: 'changed' };
	if (cmd.outletId !== (cmd.kind === 'withdraw' ? null : game.outlet.id))
		return { error: 'product' };
	if (cmd.kind === 'withdraw' && game.revision < game.rentFromRevision)
		return { error: 'withdrawLimit' };
	if (game.status === 'bankrupt') return { error: 'bankrupt' };
	if (game.status === 'complete') return { error: 'finished' };
	if (cmd.kind === 'advance' && cmd.day !== game.day) return { error: 'changed' };
	try {
		const result =
			cmd.kind === 'advance'
				? settle(game, typeof historical === 'object' ? historical : observe(game))
				: cmd.kind === 'buy'
					? purchase(game, cmd.lines, historical === true)
					: cmd.kind === 'withdraw'
						? withdraw(game, cmd.amountCents)
						: price(game, cmd.productId, cmd.retailCents);
		if ('error' in result) return result;
		if (cmd.kind === 'advance' && !validReports(result.game.reports)) return { error: 'overflow' };
		capital(result.game.businessCents, result.game.outlet.stock);
		result.game.revision = safe(BigInt(game.revision) + 1n);
		return result;
	} catch (error) {
		if (error instanceof RangeError) return { error: 'overflow' };
		throw error;
	}
}
