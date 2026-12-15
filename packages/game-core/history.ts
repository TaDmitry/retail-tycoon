import { type Command, type Effect, execute, isCommand } from './commands.ts';
import { type RentPayment, rentTerms } from './finance.ts';
import type { DayEffect, Observation } from './simulation.ts';
import { FORMAT, type Game, hydrate, matches, openingGame, record, snapshot } from './state.ts';

// Run, day and revision are implicit in the opening position and ordered entries.
type OutletEntry = [
	outletId: number,
	visitors: number,
	buyers: number,
	lines: DayEffect['lines'],
	rent?: RentPayment,
];
export type Entry =
	| [
			id: string,
			kind: 'advance',
			visitors: number,
			buyers: number,
			lines: DayEffect['lines'],
			rent?: RentPayment,
	  ]
	| [
			id: string,
			kind: 'buy',
			lines: [product: string, quantity: number, unit: number][],
			outletId?: number,
	  ]
	| [id: string, kind: 'price', product: string, previous: number, next: number, outletId?: number]
	| [id: string, kind: 'withdraw', amountCents: number]
	| [id: string, kind: 'upgrade' | 'open', outletId: number, amountCents: number]
	| [id: string, kind: 'day', outlets: OutletEntry[]]
	| [
			id: string,
			kind: 'advance',
			visitors: number,
			buyers: number,
			lines: DayEffect['lines'],
			rent: RentPayment | null,
			scope: null,
	  ];

export function pack(cmd: Command, effect: Effect): Entry {
	if (cmd.kind === 'advance' && effect.kind === 'advance') {
		if (effect.outlets)
			return [
				cmd.commandId,
				'day',
				effect.outlets.map(({ report, lines }) => {
					const outlet: OutletEntry = [report.outletId, report.visitors, report.buyers, lines];
					if (report.rent) outlet.push(report.rent);
					return outlet;
				}),
			];
		if (cmd.outletId === null)
			return [
				cmd.commandId,
				'advance',
				effect.report.visitors,
				effect.report.buyers,
				effect.lines,
				effect.report.rent ?? null,
				null,
			];
		const entry: Entry = [
			cmd.commandId,
			'advance',
			effect.report.visitors,
			effect.report.buyers,
			effect.lines,
		];
		if (effect.report.rent) entry.push(effect.report.rent);
		return entry;
	}
	if (cmd.kind === 'buy' && effect.kind === 'buy') {
		const entry: Extract<Entry, [string, 'buy', ...unknown[]]> = [
			cmd.commandId,
			'buy',
			cmd.lines.map((line) => [line.productId, line.quantity, line.unitCents]),
		];
		if (cmd.outletId !== null && cmd.outletId !== 1) entry.push(cmd.outletId);
		return entry;
	}
	if (cmd.kind === 'price' && effect.kind === 'price') {
		const entry: Extract<Entry, [string, 'price', ...unknown[]]> = [
			cmd.commandId,
			'price',
			cmd.productId,
			effect.previousCents,
			cmd.retailCents,
		];
		if (cmd.outletId !== null && cmd.outletId !== 1) entry.push(cmd.outletId);
		return entry;
	}
	if (
		(cmd.kind === 'upgrade' || cmd.kind === 'open') &&
		effect.kind === cmd.kind &&
		cmd.outletId !== null
	)
		return [cmd.commandId, cmd.kind, cmd.outletId, effect.amountCents];
	if (cmd.kind === 'withdraw' && effect.kind === 'withdraw')
		return [cmd.commandId, 'withdraw', effect.amountCents];
	throw new Error('Invalid operation');
}

function unpack(game: Game, entry: Entry): Command {
	const common = {
		gameId: game.id,
		revision: game.revision,
		commandId: entry[0],
		outletId: game.outlets[0].id,
	};
	switch (entry[1]) {
		case 'day':
			return { ...common, kind: 'advance', day: game.day, outletId: null };
		case 'advance':
			return {
				...common,
				kind: 'advance',
				day: game.day,
				outletId: entry.length === 7 ? null : common.outletId,
			};
		case 'upgrade':
		case 'open':
			return { ...common, kind: entry[1], outletId: entry[2] };
		case 'buy':
			return {
				...common,
				kind: 'buy',
				outletId: entry[3] ?? common.outletId,
				lines: entry[2].map(([productId, quantity, unitCents]) => ({
					productId,
					quantity,
					unitCents,
				})),
			};
		case 'withdraw':
			return { ...common, outletId: null, kind: 'withdraw', amountCents: entry[2] };
		case 'price':
			return {
				...common,
				kind: 'price',
				outletId: entry[5] ?? common.outletId,
				productId: entry[2],
				retailCents: entry[4],
			};
	}
}

export interface JournalCommand {
	commandId: string;
	revision: number | string;
	day: number;
	outletId: number | null;
	kind: string;
	intent: unknown;
	result: unknown;
}
export type VerifiedCommand = JournalCommand & {
	revision: number;
	intent: Command;
	result: Effect;
};
export interface Difference {
	field: string;
	expected: string;
	actual: string;
	delta: string | null;
	productId?: string;
}
export interface Reconciliation {
	status: 'balanced' | 'limited' | 'mismatch' | 'unavailable';
	fromRevision: number;
	differences: Difference[];
}
type Compare = (
	field: string,
	expected: number | string,
	actual: number | string,
	productId?: string
) => void;
function comparisons(differences: Difference[]): Compare {
	return (field, expected, actual, productId) => {
		if (String(expected) !== String(actual))
			differences.push({
				field,
				expected: String(expected),
				actual: String(actual),
				delta:
					typeof expected === 'number' && typeof actual === 'number'
						? String(BigInt(actual) - BigInt(expected))
						: null,
				...(productId === undefined ? {} : { productId }),
			});
	};
}
export function addDifference(
	audit: Reconciliation,
	field: string,
	expected: string,
	actual: string
) {
	if (expected === actual) return;
	audit.status = 'mismatch';
	audit.differences.push({
		field,
		expected,
		actual,
		delta: String(BigInt(actual) - BigInt(expected)),
	});
}

function compareGame(compare: Compare, rebuilt: Game, saved: Game) {
	compare('revision', rebuilt.revision, saved.revision);
	compare('day', rebuilt.day, saved.day);
	compare('campaign', rebuilt.status, saved.status);
	compare('businessCents', rebuilt.businessCents, saved.businessCents);
	compare('personalCents', rebuilt.personalCents, saved.personalCents);
	compare('stage', rebuilt.stage, saved.stage);
	compare('expansionCents', rebuilt.expansionCents, saved.expansionCents);
	for (const { id } of rebuilt.outlets
		.concat(saved.outlets)
		.filter(
			(outlet, index, all) => all.findIndex((candidate) => candidate.id === outlet.id) === index
		)) {
		const expected = rebuilt.outlets.find((outlet) => outlet.id === id);
		const actual = saved.outlets.find((outlet) => outlet.id === id);
		const prefix = 'outlet.' + String(id) + '.';
		if (!expected || !actual) {
			compare(prefix + 'existence', String(Boolean(expected)), String(Boolean(actual)));
			continue;
		}
		compare(prefix + 'type', expected.type, actual.type);
		compare(prefix + 'openedDay', expected.openedDay, actual.openedDay);
		correction(compare, expected.rent, actual.rent, prefix + 'rent');
		for (const row of expected.stock) {
			const value = actual.stock.find((stock) => stock.productId === row.productId);
			if (!value) {
				compare(prefix + 'product', row.productId, 'missing', row.productId);
				continue;
			}
			compare(prefix + 'stockQuantity', row.quantity, value.quantity, row.productId);
			compare(prefix + 'stockCost', row.totalCostCents, value.totalCostCents, row.productId);
			compare(prefix + 'retailPrice', row.retailCents, value.retailCents, row.productId);
		}
	}
}
function correction(compare: Compare, expected: unknown, actual: unknown, field: string) {
	if (matches(expected, actual)) return;
	if (
		typeof expected === 'number' &&
		Number.isSafeInteger(expected) &&
		typeof actual === 'number' &&
		Number.isSafeInteger(actual)
	) {
		compare(field, expected, actual);
		return;
	}
	if (Array.isArray(expected) && Array.isArray(actual) && expected.length === actual.length) {
		for (const [index, value] of expected.entries())
			correction(compare, value, actual[index], field + '.' + String(index));
		return;
	}
	if (
		record(expected) &&
		record(actual) &&
		Object.keys(expected).length === Object.keys(actual).length
	) {
		for (const [key, value] of Object.entries(expected))
			correction(compare, value, actual[key], field + '.' + key);
		return;
	}
	compare(field, JSON.stringify(expected), JSON.stringify(actual));
}
function observation(game: Game, outletId: number, report: unknown, lines: unknown): Observation {
	const outlet = game.outlets.find((item) => item.id === outletId);
	if (!outlet || !record(report) || !Array.isArray(lines))
		throw new RangeError('Invalid observation');
	const saved = new Map((lines as DayEffect['lines']).map((line) => [line[0], line[1]]));
	return {
		visitors: Number(report.visitors),
		buyers: Number(report.buyers),
		demand: outlet.stock.map((row) => saved.get(row.productId) ?? NaN),
	};
}

function observations(game: Game, result: unknown) {
	if (!record(result)) throw new RangeError('Invalid day');
	if (!Array.isArray(result.outlets))
		return observation(game, game.outlets[0].id, result.report, result.lines);
	return new Map(
		(result.outlets as unknown[]).map((item) => {
			if (!record(item) || !record(item.report)) throw new RangeError('Invalid outlet day');
			const id = Number(item.report.outletId);
			return [id, observation(game, id, item.report, item.lines)] as const;
		})
	);
}

function compactObservations(game: Game, entry: Entry) {
	if (entry[1] === 'day')
		return new Map(
			entry[2].map(
				([id, visitors, buyers, lines]) =>
					[id, observation(game, id, { visitors, buyers }, lines)] as const
			)
		);
	if (entry[1] !== 'advance') throw new RangeError('Invalid day');
	return observation(game, game.outlets[0].id, { visitors: entry[2], buyers: entry[3] }, entry[4]);
}

function replay(saved: Game, history: readonly unknown[], compact: boolean, repeatId?: string) {
	const differences: Difference[] = [];
	const compare = comparisons(differences);
	const commands: VerifiedCommand[] = [];
	const entries: Entry[] = [];
	const seen = new Set<string>();
	let prior: Command | undefined;
	let rebuilt = openingGame(saved);
	for (const [index, raw] of history.entries()) {
		const seq = String(index + 1);
		try {
			const beforeComparison = differences.length;
			if (rebuilt.revision === saved.rentFromRevision) {
				compare('rentOpeningDay', rentTerms(rebuilt.day).firstDay, saved.outlets[0].rent.firstDay);
			}
			const entry = raw as Entry;
			const row = raw as JournalCommand;
			const intent = compact ? unpack(rebuilt, entry) : row.intent;
			if (!isCommand(intent)) throw new RangeError('Invalid command');
			if (seen.has(intent.commandId)) {
				compare('duplicate.' + seq, 'unique', intent.commandId);
				break;
			}
			seen.add(intent.commandId);
			if (intent.commandId === repeatId) prior = intent;
			if (!compact) {
				compare('order.' + seq, rebuilt.revision + 1, row.revision);
				compare('day.' + seq, rebuilt.day, row.day);
				compare('operationId.' + seq, intent.commandId, row.commandId);
				compare('outlet.' + seq, String(intent.outletId), String(row.outletId));
				compare('type.' + seq, intent.kind, row.kind);
			}
			const result = execute(
				rebuilt,
				intent,
				intent.kind === 'advance'
					? compact
						? compactObservations(rebuilt, entry)
						: observations(rebuilt, row.result)
					: true
			);
			if ('error' in result) {
				compare('operation.' + seq, 'valid', result.error);
				break;
			}
			const packed = pack(intent, result.effect);
			correction(
				compare,
				compact ? packed : result.effect,
				compact ? raw : row.result,
				'operation.' + seq
			);
			if (differences.length !== beforeComparison) break;
			entries.push(packed);
			commands.push({
				commandId: intent.commandId,
				revision: result.game.revision,
				day: rebuilt.day,
				outletId: intent.outletId,
				kind: intent.kind,
				intent,
				result: result.effect,
			});
			rebuilt = result.game;
		} catch {
			compare('operation.' + seq, 'valid', 'invalid');
			break;
		}
	}
	if (rebuilt.revision === saved.rentFromRevision) {
		const nextDay = rebuilt.status === 'complete' ? rebuilt.day + 1 : rebuilt.day;
		compare('rentOpeningDay', rentTerms(nextDay).firstDay, saved.outlets[0].rent.firstDay);
	}
	compareGame(compare, rebuilt, saved);
	if (!compact) correction(compare, rebuilt.reports, saved.reports, 'reports');
	const audit: Reconciliation = {
		status: differences.length ? 'mismatch' : saved.opening ? 'limited' : 'balanced',
		fromRevision: openingGame(saved).revision,
		differences,
	};
	return { rebuilt, commands, entries, prior, audit };
}

export function reconcile(game: Game, records: JournalCommand[]) {
	return replay(game, records, false);
}
export function encodeGuest(game: Game, operations: Entry[]) {
	return JSON.stringify({ ...snapshot(game), operations });
}
export function inspectGuest(value: unknown, repeatId?: string) {
	if (!record(value)) return null;
	const { operations, ...state } = value;
	if (value.format === 1 || value.format === 2) {
		const game = hydrate(value, []);
		return game ? { game, ...replay(game, [], true) } : null;
	}
	if (
		(value.format !== FORMAT && value.format !== 4 && value.format !== 3) ||
		!Array.isArray(operations)
	)
		return null;
	const game = hydrate(state, [], false);
	if (!game) return null;
	const result = replay(game, operations, true, repeatId);
	return { ...result, game: { ...game, reports: result.rebuilt.reports } };
}
export function decodeGuest(value: unknown, repeatId?: string) {
	const saved = inspectGuest(value, repeatId);
	return saved && saved.audit.status !== 'mismatch' ? saved : null;
}
