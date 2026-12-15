import { catalog } from './catalog.ts';
import { type RentTerms, rentTerms } from './finance.ts';
import { createOutlet, isNatural, isValuation, KIOSK_CAPACITY, type Outlet } from './inventory.ts';
import { type Report, validReports } from './simulation.ts';
export const FORMAT = 4;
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
	status: 'active' | 'complete' | 'bankrupt';
	reports: Report[];
	stage: 'kiosk';
	businessCents: number;
	personalCents: number;
	outlet: Outlet & { rent: RentTerms };
	rentFromRevision: number;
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
	return {
		...initial(id, seed),
		reports: [],
		format: FORMAT,
		outlet: { ...createOutlet(1), rent: rentTerms(1) },
		rentFromRevision: 1,
	};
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
	const base = { ...createGame(game.id, game.seed), ...game.opening };
	return {
		...base,
		opening: game.opening,
		rentFromRevision: game.rentFromRevision,
		outlet: { ...base.outlet, rent: { ...game.outlet.rent, nextDay: game.outlet.rent.firstDay } },
	};
}

export function decodeGame(value: unknown, verify = true): Game | null {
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
		const {
			opening,
			reports,
			rentFromRevision,
			outlet: { rent, ...outlet },
			...base
		} = game;
		const legacy = { ...base, outlet, operations: [] };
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
		return {
			...game,
			...position,
			outlet: { ...position.outlet, rent },
			rentFromRevision: position.revision,
			opening: position,
		};
	}
	if (value.format === 3) {
		if (!isNatural(value.revision) || !isNatural(value.day) || !record(value.outlet)) return null;
		const rent = rentTerms(value.status === 'complete' ? start.campaignDays + 1 : value.day);
		return decodeGame(
			{
				...value,
				format: FORMAT,
				rentFromRevision: value.revision,
				outlet: { ...value.outlet, rent },
			},
			verify
		);
	}
	if (value.format !== FORMAT || !record(value.outlet)) return null;
	const { rent, ...outlet } = value.outlet;
	const current = readPosition({ ...value, outlet });
	if (!current || !record(rent) || !isNatural(rent.firstDay) || !rent.firstDay) return null;
	const terms = rentTerms(rent.firstDay);
	if (
		!isNatural(rent.nextDay) ||
		rent.nextDay < terms.firstDay ||
		rent.nextDay > 390 ||
		(rent.nextDay - terms.firstDay) % terms.period !== 0
	)
		return null;
	terms.nextDay = rent.nextDay;
	if (value.opening !== null) {
		if (!record(value.opening)) return null;
		const opening = readPosition(value.opening);
		if (!opening || !matches(opening, value.opening)) return null;
		game.opening = opening;
	}
	const initial = openingGame(game);
	if (
		!isNatural(value.rentFromRevision) ||
		value.rentFromRevision < initial.revision ||
		value.rentFromRevision > current.revision ||
		current.revision < initial.revision ||
		!isNatural(value.day) ||
		!value.day ||
		value.day > start.campaignDays ||
		(value.status !== 'active' && value.status !== 'complete' && value.status !== 'bankrupt') ||
		!validReports(value.reports)
	)
		return null;
	const expected: Game = {
		...game,
		...current,
		reports: value.reports,
		rentFromRevision: value.rentFromRevision,
		outlet: { ...current.outlet, rent: terms },
		day: value.day,
		status: value.status,
	};
	if (!matches(value, expected)) return null;
	return !verify || consistent(expected, initial) ? expected : null;
}

function consistent(game: Game, initial: Game) {
	if (
		game.revision === initial.revision &&
		(game.personalCents !== initial.personalCents ||
			game.businessCents !== initial.businessCents ||
			!matches(game.outlet.stock, initial.outlet.stock))
	)
		return false;
	const last = game.reports.at(-1);
	const status =
		last?.rent?.status === 'unpaid'
			? 'bankrupt'
			: last?.day === start.campaignDays
				? 'complete'
				: 'active';
	if (
		game.status !== status ||
		game.day !== (status === 'active' ? game.reports.length + 1 : last?.day) ||
		game.revision - initial.revision < game.reports.length ||
		game.personalCents < initial.personalCents
	)
		return false;
	const rent = game.outlet.rent;
	const payments = game.reports.filter((report) => report.rent);
	if (
		payments.some(
			(report, index) =>
				report.day !== rent.firstDay + index * rent.period ||
				report.rent?.amountCents !== rent.amountCents
		)
	)
		return false;
	if (
		rent.nextDay !==
			rent.firstDay + (payments.length - Number(status === 'bankrupt')) * rent.period ||
		(status === 'active' && rent.nextDay < game.day)
	)
		return false;
	let units = initial.outlet.stock.reduce((sum, row) => sum + row.quantity, 0);
	for (const report of game.reports) {
		if (report.endingUnits + report.sold < units) return false;
		units = report.endingUnits;
	}
	if (game.outlet.stock.reduce((sum, row) => sum + row.quantity, 0) < units) return false;
	const capital = (position: Game) =>
		position.outlet.stock.reduce(
			(sum, row) => sum + BigInt(row.totalCostCents),
			BigInt(position.businessCents) + BigInt(position.personalCents)
		);
	const total = capital(game);
	return (
		total ===
		game.reports.reduce(
			(sum, report) => sum + BigInt(report.netCents ?? report.grossCents),
			capital(initial)
		)
	);
}

export function isGame(value: unknown, verify = true): value is Game {
	return record(value) && value.format === FORMAT && decodeGame(value, verify) !== null;
}
export function version(game: Game) {
	return game.id + ':' + String(game.revision);
}
export function snapshot(game: Game) {
	const { reports, ...state } = game;
	return state;
}
export function hydrate(state: unknown, reports: unknown, verify = true) {
	if (!record(state) || !Array.isArray(reports) || Object.hasOwn(state, 'reports')) return null;
	if (state.format === FORMAT || state.format === 3)
		return decodeGame({ ...state, reports }, verify);
	return reports.length === 0 ? decodeGame(state) : null;
}
