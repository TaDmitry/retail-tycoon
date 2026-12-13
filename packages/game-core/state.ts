import { catalog } from './catalog.ts';
import { createOutlet, isNatural, isValuation, KIOSK_CAPACITY, type Outlet } from './inventory.ts';
import { type Report, validReports } from './simulation.ts';
export const FORMAT = 3;
const start = { campaignDays: 365, capitalCents: 1_000_000, personalCents: 0, day: 1 } as const;

interface Opening {
	revision: number;
	businessCents: number;
	personalCents: number;
	outlet: Outlet;
}
export interface Game {
	format: typeof FORMAT;
	id: string;
	seed: string;
	revision: number;
	start: typeof start;
	day: number;
	status: 'active' | 'complete';
	reports: Report[];
	stage: 'kiosk';
	businessCents: number;
	personalCents: number;
	outlet: Outlet;
	opening: Opening | null;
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
		opening: null,
	} as const;
}
export function createGame(id: string, seed: string): Game {
	return { ...initial(id, seed), reports: [], format: FORMAT, outlet: createOutlet(1) };
}
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
// JSONB can reorder object keys.
export function matches(value: unknown, expected: unknown): boolean {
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

export function record(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readPosition(value: Record<string, unknown>): Opening | null {
	if (
		!isNatural(value.revision) ||
		!value.revision ||
		!isNatural(value.businessCents) ||
		!isNatural(value.personalCents) ||
		!record(value.outlet) ||
		!Array.isArray(value.outlet.stock)
	)
		return null;
	const outlet = createOutlet(1);
	const stock: unknown[] = value.outlet.stock;
	if (stock.length !== catalog.length) return null;
	let used = 0;
	for (const [index, row] of stock.entries()) {
		const slot = outlet.stock[index];
		if (
			!slot ||
			!record(row) ||
			!isNatural(row.quantity) ||
			row.quantity > KIOSK_CAPACITY ||
			!isNatural(row.totalCostCents) ||
			!isNatural(row.retailCents) ||
			!row.retailCents ||
			!isValuation({ quantity: row.quantity, totalCostCents: row.totalCostCents })
		)
			return null;
		used += row.quantity;
		slot.quantity = row.quantity;
		slot.retailCents = row.retailCents;
		slot.totalCostCents = row.totalCostCents;
	}
	if (used > KIOSK_CAPACITY || !matches(value.outlet, outlet)) return null;
	return {
		revision: value.revision,
		businessCents: value.businessCents,
		personalCents: value.personalCents,
		outlet,
	};
}

export function openingGame(game: Game): Game {
	return { ...createGame(game.id, game.seed), ...game.opening, opening: game.opening };
}

export function decodeGame(value: unknown): Game | null {
	if (
		!record(value) ||
		typeof value.id !== 'string' ||
		!uuid.test(value.id) ||
		typeof value.seed !== 'string' ||
		!uuid.test(value.seed)
	)
		return null;
	const game = createGame(value.id, value.seed);
	if (value.format === 1 || value.format === 2) {
		const { opening, reports, ...base } = game;
		const legacy = { ...base, operations: [] };
		if (value.format === 1)
			return matches(value, {
				...legacy,
				format: 1,
				stock: [],
				outlet: { id: 1, type: 'kiosk', tenure: 'rented' },
			})
				? game
				: null;
		const position = readPosition(value);
		if (!position || !matches(value, { ...legacy, ...position, format: 2 })) return null;
		return { ...game, ...position, opening: position };
	}
	const current = readPosition(value);
	if (!current) return null;
	if (value.opening !== null) {
		if (!record(value.opening)) return null;
		game.opening = readPosition(value.opening);
		if (!game.opening) return null;
	}
	const initialState = openingGame(game);
	if (
		current.revision < initialState.revision ||
		current.personalCents !== initialState.personalCents
	)
		return null;
	if (
		current.revision === initialState.revision &&
		!matches(current, {
			revision: initialState.revision,
			businessCents: initialState.businessCents,
			personalCents: initialState.personalCents,
			outlet: initialState.outlet,
		})
	)
		return null;
	if (!validReports(value.reports)) return null;
	const reports = value.reports;
	if (current.revision - initialState.revision < reports.length) return null;
	// The kiosk can only gain inventory between consecutive closings.
	let units = initialState.outlet.stock.reduce((sum, row) => sum + row.quantity, 0);
	for (const report of reports) {
		if (report.endingUnits + report.sold < units) return null;
		units = report.endingUnits;
	}
	if (current.outlet.stock.reduce((sum, row) => sum + row.quantity, 0) < units) return null;
	const capital = (position: Opening) =>
		position.outlet.stock.reduce(
			(sum, row) => sum + BigInt(row.totalCostCents),
			BigInt(position.businessCents)
		);
	const total = capital(current);
	if (total !== reports.reduce((sum, r) => sum + BigInt(r.grossCents), capital(initialState)))
		return null;
	if (current.revision !== initialState.revision && total > BigInt(Number.MAX_SAFE_INTEGER))
		return null;
	const expected: Game = {
		...game,
		...current,
		reports,
		day: Math.min(reports.length + 1, start.campaignDays),
		status: reports.length === start.campaignDays ? 'complete' : 'active',
	};
	return matches(value, expected) ? expected : null;
}
export function isGame(value: unknown): value is Game {
	return record(value) && value.format === FORMAT && decodeGame(value) !== null;
}
export function version(game: Game) {
	return game.id + ':' + String(game.revision);
}
export function snapshot(game: Game) {
	const { reports, ...state } = game;
	return state;
}
export function hydrate(state: unknown, reports: unknown) {
	if (!record(state) || !Array.isArray(reports) || Object.hasOwn(state, 'reports')) return null;
	if (state.format === FORMAT) return decodeGame({ ...state, reports });
	return reports.length === 0 ? decodeGame(state) : null;
}
