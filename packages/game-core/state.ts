import { type AutomationRule, validRules } from './automation.ts';
import { type RentTerms, rentTerms } from './finance.ts';
import {
	activateForecasts,
	currentForecastBasis,
	type ForecastBasis,
	type ForecastOutlet,
	validForecastBasis,
	validForecasts,
} from './forecast.ts';
import { createOutlet, isNatural, isValuation, type Outlet, outletRules } from './inventory.ts';
import { decodeLegacyGame } from './legacy-state.ts';
import { type Report, validReports } from './simulation.ts';
import { matches, record, uuid } from './validation.ts';

export { matches, record, uuid } from './validation.ts';
export const FORMAT = 7;
const start = { campaignDays: 365, capitalCents: 1_000_000, personalCents: 0, day: 1 } as const;

interface Opening {
	revision: number;
	businessCents: number;
	personalCents: number;
	outlet: Outlet;
}
export interface TradingOutlet extends Outlet {
	openedDay: number;
	rent: RentTerms;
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
	rules: AutomationRule[];
	adaptFromRevision: number;
	forecastBasis: ForecastBasis;
	forecasts: ForecastOutlet[];
	stage: 'kiosk' | 'store' | 'chain';
	businessCents: number;
	personalCents: number;
	outlets: [TradingOutlet, ...TradingOutlet[]];
	expansionCents: number;
	rentFromRevision: number;
	opening: Opening | null;
}

export function createGame(id: string, seed: string): Game {
	return activateForecasts({
		id,
		seed,
		format: FORMAT,
		revision: 1,
		start: { ...start },
		day: start.day,
		status: 'active',
		reports: [],
		rules: [],
		adaptFromRevision: 1,
		forecasts: [],
		forecastBasis: currentForecastBasis(),
		stage: 'kiosk',
		businessCents: start.capitalCents,
		personalCents: start.personalCents,
		outlets: [{ ...createOutlet(1), openedDay: 1, rent: rentTerms(1) }],
		expansionCents: 0,
		rentFromRevision: 1,
		opening: null,
	});
}

export function openingGame(game: Game): Game {
	const base = createGame(game.id, game.seed);
	const firstDay = game.outlets[0].rent.firstDay;
	const outlet = game.opening?.outlet ?? base.outlets[0];
	return activateForecasts({
		...base,
		forecasts: [],
		adaptFromRevision: game.adaptFromRevision,
		forecastBasis: game.forecastBasis,
		revision: game.opening?.revision ?? base.revision,
		businessCents: game.opening?.businessCents ?? base.businessCents,
		personalCents: game.opening?.personalCents ?? base.personalCents,
		opening: game.opening,
		rentFromRevision: game.rentFromRevision,
		outlets: [{ ...outlet, openedDay: 1, rent: rentTerms(firstDay) }],
	});
}

function validOutlet(value: unknown, id: number): value is TradingOutlet {
	if (
		!record(value) ||
		(value.type !== 'kiosk' && value.type !== 'store') ||
		!isNatural(value.openedDay) ||
		!value.openedDay ||
		value.openedDay > start.campaignDays ||
		!record(value.rent) ||
		!isNatural(value.rent.firstDay) ||
		!value.rent.firstDay ||
		!isNatural(value.rent.nextDay) ||
		value.rent.nextDay < value.rent.firstDay ||
		value.rent.nextDay > 424 ||
		!Array.isArray(value.stock)
	)
		return false;
	const outlet = createOutlet(id, value.type);
	const rent = {
		...rentTerms(value.rent.firstDay),
		firstDay: value.rent.firstDay,
		nextDay: value.rent.nextDay,
		amountCents: outletRules[value.type].rent,
	};
	if ((rent.nextDay - rent.firstDay) % rent.period || outlet.stock.length !== value.stock.length)
		return false;
	let units = 0;
	for (const [index, row] of outlet.stock.entries()) {
		const actual: unknown = value.stock[index];
		if (
			!record(actual) ||
			!isNatural(actual.quantity) ||
			!isNatural(actual.totalCostCents) ||
			!isNatural(actual.retailCents) ||
			!actual.retailCents ||
			!isValuation({ quantity: actual.quantity, totalCostCents: actual.totalCostCents })
		)
			return false;
		units += actual.quantity;
		row.quantity = actual.quantity;
		row.totalCostCents = actual.totalCostCents;
		row.retailCents = actual.retailCents;
	}
	return (
		units <= outlet.capacity && matches(value, { ...outlet, openedDay: value.openedDay, rent })
	);
}

export function decodeGame(value: unknown, verify = true): Game | null {
	if (!record(value)) return null;
	if (value.format === 5) {
		if (Object.hasOwn(value, 'rules')) return null;
		const upgraded = decodeGame({ ...value, format: 6, rules: [] }, verify);
		return upgraded?.reports.some((report) => report.automation) ? null : upgraded;
	}
	if (value.format !== FORMAT && value.format !== 6) {
		const legacy = decodeLegacyGame(value, verify);
		if (!legacy) return null;
		const { outlet, ...state } = legacy;
		return activateForecasts({
			...state,
			rules: [],
			format: FORMAT,
			adaptFromRevision: state.revision,
			forecasts: [],
			forecastBasis: currentForecastBasis(),
			outlets: [{ ...outlet, openedDay: 1 }],
			expansionCents: 0,
		});
	}
	if (
		typeof value.id !== 'string' ||
		!uuid.test(value.id) ||
		typeof value.seed !== 'string' ||
		!uuid.test(value.seed) ||
		!matches(value.start, start) ||
		!isNatural(value.revision) ||
		!value.revision ||
		!isNatural(value.day) ||
		!value.day ||
		value.day > start.campaignDays ||
		!isNatural(value.businessCents) ||
		!isNatural(value.personalCents) ||
		!isNatural(value.expansionCents) ||
		!isNatural(value.rentFromRevision) ||
		!value.rentFromRevision ||
		value.rentFromRevision > value.revision ||
		(value.status !== 'active' && value.status !== 'complete' && value.status !== 'bankrupt') ||
		!Array.isArray(value.outlets) ||
		!validOutlet(value.outlets[0], 1) ||
		value.outlets[0].openedDay !== 1 ||
		(value.outlets.length !== 1 &&
			(value.outlets.length !== 2 ||
				!validOutlet(value.outlets[1], 2) ||
				value.outlets[1].type !== 'store' ||
				value.outlets[1].openedDay > value.day)) ||
		value.stage !== (value.outlets.length === 2 ? 'chain' : value.outlets[0].type) ||
		(value.stage === 'chain' && value.outlets[0].type !== 'store') ||
		!validReports(value.reports) ||
		Object.keys(value).length !== (value.format === 6 ? 16 : 19)
	)
		return null;
	if (value.opening !== null) {
		if (
			!record(value.opening) ||
			Object.keys(value.opening).length !== 4 ||
			!isNatural(value.opening.revision) ||
			value.opening.revision > value.rentFromRevision ||
			!isNatural(value.opening.businessCents) ||
			!isNatural(value.opening.personalCents) ||
			!record(value.opening.outlet) ||
			value.opening.outlet.type !== 'kiosk' ||
			Object.hasOwn(value.opening.outlet, 'rent') ||
			Object.hasOwn(value.opening.outlet, 'openedDay') ||
			!validOutlet({ ...value.opening.outlet, openedDay: 1, rent: rentTerms(1) }, 1)
		)
			return null;
	}
	const snapshot = value as unknown as Game;
	if (!validRules(value.rules, snapshot.outlets, verify)) return null;
	let game = snapshot;
	if (value.format === 6) {
		if (
			snapshot.rules.some((rule) => rule.mode !== undefined) ||
			snapshot.reports.some((report) => {
				const oversized = (row: Report, cap: number) =>
					row.automation?.items.some(
						(item) => item[2] <= 0 || item[2] > cap || item[3] === 'target'
					);
				return report.outlets
					? report.outlets.some((row) => oversized(row, outletRules.store.capacity))
					: oversized(report, outletRules.kiosk.capacity);
			})
		)
			return null;
		game = activateForecasts({
			...snapshot,
			format: FORMAT,
			adaptFromRevision: snapshot.revision,
			forecastBasis: currentForecastBasis(),
			forecasts: [],
		});
	} else if (
		!isNatural(value.adaptFromRevision) ||
		value.adaptFromRevision < snapshot.rentFromRevision ||
		value.adaptFromRevision > snapshot.revision ||
		!validForecastBasis(value.forecastBasis) ||
		!validForecasts(value.forecasts, snapshot, verify)
	)
		return null;
	return !verify || consistent(game) ? game : null;
}

function consistent(game: Game) {
	const last = game.reports.at(-1);
	const unpaid =
		last?.rent?.status === 'unpaid' ||
		last?.outlets?.some((report) => report.rent?.status === 'unpaid');
	const status = unpaid ? 'bankrupt' : last?.day === start.campaignDays ? 'complete' : 'active';
	const initial = openingGame(game);
	const capital = (position: Game) =>
		position.outlets
			.flatMap((outlet) => outlet.stock)
			.reduce(
				(sum, row) => sum + BigInt(row.totalCostCents),
				BigInt(position.businessCents) + BigInt(position.personalCents)
			);
	const reportProfit = game.reports.reduce(
		(sum, report) => sum + BigInt(report.netCents ?? report.grossCents),
		0n
	);
	return (
		game.status === status &&
		game.day === (status === 'active' ? game.reports.length + 1 : last?.day) &&
		game.revision - initial.revision >= game.reports.length + game.rules.length &&
		game.personalCents >= initial.personalCents &&
		(status !== 'active' || game.outlets.every((outlet) => outlet.rent.nextDay >= game.day)) &&
		capital(game) === capital(initial) + reportProfit - BigInt(game.expansionCents)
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
	if (
		state.format === FORMAT ||
		state.format === 6 ||
		state.format === 5 ||
		state.format === 4 ||
		state.format === 3
	)
		return decodeGame({ ...state, reports }, verify);
	return reports.length === 0 ? decodeGame(state) : null;
}
