import { catalog } from './catalog.ts';
import { availableBusiness, capital, safe, withdrawalLimit } from './finance.ts';
import { isNatural, type Outlet, receiveStock, type Stock } from './inventory.ts';
import { develop, type Development } from './progression.ts';
import { type DayEffect, type Observation, settle, validNewReport } from './simulation.ts';
import { type Game, record, type TradingOutlet, uuid } from './state.ts';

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
	| { kind: 'withdraw'; amountCents: number }
	| { kind: 'upgrade' }
	| { kind: 'open' };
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
	| { kind: 'withdraw' | Development; amountCents: number };
export const failures = [
	'changed',
	'reuse',
	'inconsistent',
	'capacity',
	'development',
	'developmentProfit',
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
		(value.outletId === null
			? value.kind !== 'withdraw' && value.kind !== 'advance'
			: value.kind === 'withdraw' || !isNatural(value.outletId) || !value.outletId)
	)
		return false;
	const size = Object.keys(value).length;
	if (value.kind === 'withdraw') return size === 6 && typeof value.amountCents === 'number';
	if (value.kind === 'upgrade' || value.kind === 'open') return size === 5;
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
		const product = catalog.find((p) => p.id === line.productId);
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
		total += BigInt(line.quantity) * BigInt(line.unitCents);
		quantity += BigInt(line.quantity);
	}
	if (quantity > BigInt(freeSpace(outlet))) return 'capacity';
	if (total > BigInt(game.businessCents)) return 'funds';
	if (game.revision >= game.rentFromRevision && total > BigInt(availableBusiness(game)))
		return 'reserve';
	return { quantity: safe(quantity), totalCents: safe(total) };
}
function withStock(game: Game, outlet: TradingOutlet, stock: Stock[]): Game['outlets'] {
	const [first, ...others] = game.outlets;
	const update = (existing: TradingOutlet) =>
		existing.id === outlet.id ? { ...existing, stock } : existing;
	return [update(first), ...others.map(update)];
}
function purchase(game: Game, outlet: TradingOutlet, lines: Line[], historical: boolean): Outcome {
	const order = quote(game, lines, historical, outlet);
	if (typeof order === 'string') return { error: order };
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
function price(game: Game, outlet: TradingOutlet, productId: string, retailCents: number): Outcome {
	if (!isNatural(retailCents) || !retailCents || retailCents > MAX_PRICE_CENTS)
		return { error: 'priceError' };
	const target = outlet.stock.find((row) => row.productId === productId);
	if (!target) return { error: 'product' };
	const stock = outlet.stock.map((row) => (row === target ? { ...row, retailCents } : row));
	return {
		game: { ...game, outlets: withStock(game, outlet, stock) },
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
	historical: boolean | Observation | ReadonlyMap<number, Observation> = false
): Outcome {
	if (game.id !== cmd.gameId || game.revision !== cmd.revision) return { error: 'changed' };
	if (!isCommand(cmd)) return { error: 'changed' };
	if (
		cmd.kind === 'advance' &&
		cmd.outletId !== null &&
		(game.stage !== 'kiosk' || cmd.outletId !== game.outlets[0].id)
	)
		return { error: 'product' };
	const outlet = game.outlets.find((candidate) => candidate.id === cmd.outletId);
	if (cmd.kind === 'withdraw' && game.revision < game.rentFromRevision)
		return { error: 'withdrawLimit' };
	if (game.status === 'bankrupt') return { error: 'bankrupt' };
	if (game.status === 'complete') return { error: 'finished' };
	if (cmd.kind === 'advance' && cmd.day !== game.day) return { error: 'changed' };
	try {
		let result: Outcome;
		switch (cmd.kind) {
			case 'advance':
				result = settle(game, typeof historical === 'object' ? historical : undefined);
				break;
			case 'upgrade':
			case 'open':
				result = develop(game, cmd.kind, cmd.outletId);
				break;
			case 'withdraw':
				result = withdraw(game, cmd.amountCents);
				break;
			case 'buy':
				if (!outlet) return { error: 'product' };
				result = purchase(game, outlet, cmd.lines, historical === true);
				break;
			case 'price':
				if (!outlet) return { error: 'product' };
				result = price(game, outlet, cmd.productId, cmd.retailCents);
				break;
		}
		if ('error' in result) return result;
		if (cmd.kind === 'advance' && !validNewReport(result.game.reports))
			return { error: 'overflow' };
		capital(
			result.game.businessCents,
			result.game.outlets.flatMap((item) => item.stock)
		);
		result.game.revision = safe(BigInt(game.revision) + 1n);
		return result;
	} catch (error) {
		if (error instanceof RangeError) return { error: 'overflow' };
		throw error;
	}
}
