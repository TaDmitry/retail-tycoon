import { catalog } from './catalog.ts';
import { createOutlet, isNatural, isValuation, KIOSK_CAPACITY, type Outlet } from './inventory.ts';
export * from './catalog.ts';
export * from './inventory.ts';
export const FORMAT = 2;
const start = { campaignDays: 365, capitalCents: 1_000_000, personalCents: 0, day: 1 } as const;

export interface Game {
	format: typeof FORMAT;
	id: string;
	seed: string;
	revision: number;
	start: typeof start;
	day: number;
	status: 'active';
	stage: 'kiosk';
	businessCents: number;
	personalCents: number;
	outlet: Outlet;
	operations: [];
}
function initial(id: string, seed: string) {
	return {
		id,
		seed,
		revision: 1,
		start: { ...start },
		day: start.day,
		status: 'active',
		stage: 'kiosk',
		businessCents: start.capitalCents,
		personalCents: start.personalCents,
		operations: [],
	} as const;
}
export function createGame(id: string, seed: string): Game {
	return { ...initial(id, seed), operations: [], format: FORMAT, outlet: createOutlet(1) };
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
// JSONB can reorder object keys.
function matches(value: unknown, expected: unknown): boolean {
	if (Array.isArray(expected))
		return (
			Array.isArray(value) &&
			value.length === expected.length &&
			expected.every((item: unknown, index) => matches(value[index], item))
		);
	if (typeof expected !== 'object' || expected === null) return value === expected;
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
	return (
		Object.keys(value).length === Object.keys(expected).length &&
		Object.entries(expected).every(
			([key, item]) =>
				Object.hasOwn(value, key) && matches((value as Record<string, unknown>)[key], item)
		)
	);
}

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function isGame(value: unknown): value is Game {
	if (
		!record(value) ||
		typeof value.id !== 'string' ||
		!uuid.test(value.id) ||
		typeof value.seed !== 'string' ||
		!uuid.test(value.seed) ||
		!isNatural(value.revision) ||
		!value.revision ||
		value.day !== start.day ||
		!isNatural(value.businessCents) ||
		!isNatural(value.personalCents) ||
		!record(value.outlet) ||
		!Array.isArray(value.outlet.stock)
	)
		return false;
	const stock: unknown[] = value.outlet.stock;
	if (stock.length !== catalog.length) return false;
	let used = 0;
	const expected = createGame(value.id, value.seed);
	for (const [index, row] of stock.entries()) {
		if (
			!record(row) ||
			row.productId !== catalog[index]?.id ||
			!isNatural(row.quantity) ||
			row.quantity > KIOSK_CAPACITY ||
			!isNatural(row.totalCostCents) ||
			!isNatural(row.retailCents) ||
			row.retailCents === 0 ||
			!isValuation({ quantity: row.quantity, totalCostCents: row.totalCostCents })
		)
			return false;
		used += row.quantity;
		const slot = expected.outlet.stock[index];
		if (!slot) return false;
		slot.quantity = row.quantity;
		slot.retailCents = row.retailCents;
		slot.totalCostCents = row.totalCostCents;
	}
	expected.revision = value.revision;
	expected.businessCents = value.businessCents;
	expected.personalCents = value.personalCents;
	return used <= KIOSK_CAPACITY && matches(value, expected);
}
export function decodeGame(value: unknown): Game | null {
	if (isGame(value)) return value;
	if (
		!record(value) ||
		typeof value.id !== 'string' ||
		!uuid.test(value.id) ||
		typeof value.seed !== 'string' ||
		!uuid.test(value.seed)
	)
		return null;
	const legacy = {
		...initial(value.id, value.seed),
		format: 1,
		outlet: { id: 1, type: 'kiosk', tenure: 'rented' },
		stock: [],
	};
	return matches(value, legacy) ? createGame(value.id, value.seed) : null;
}
export function version(game: Game) {
	return game.id + ':' + String(game.revision);
}
