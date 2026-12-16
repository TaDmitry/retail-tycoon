import type { AutomationReason, AutomationRule } from './automation.ts';
import { type Command, type Effect, execute, isCommand } from './commands.ts';
import type { EconomyVersion } from './economy.ts';
import type { EventKind } from './events.ts';
import { type RentPayment, rentTerms } from './finance.ts';
import {
	activateForecasts,
	type ForecastDay,
	type ForecastEpoch,
	type ForecastStart,
} from './forecast.ts';
import type { AdCampaign } from './marketing.ts';
import type { DayEffect, Observation } from './simulation.ts';
import { FORMAT, type Game, hydrate, matches, openingGame, record, snapshot } from './state.ts';
import type { DeliveryReason, SupplyContract } from './suppliers.ts';

// Run, day and revision are implicit in the opening position and ordered entries.
type OutletEntry = [
	outletId: number,
	visitors: number,
	buyers: number,
	lines: DayEffect['lines'],
	rent?: RentPayment,
];
// Separate historical quotes from the checked output. A quote cannot validate itself:
// the reconstructed cost is independently compared even on a skipped order.
type CompactCheck = [
	ruleId: string,
	threshold: number,
	quantity: number,
	maxUnitCents: number | null,
	maxBudgetCents: number | null,
	stockBefore: number,
	totalCents: number,
	reason: AutomationReason,
	adaptive?: readonly [
		forecastScaled: number,
		coverageDays: number,
		targetStock: number,
		epoch: number,
	],
];
type CoreEntry =
	| [id: string, kind: 'advertise', campaign: AdCampaign, replacedCampaignId: string | null]
	| [id: string, kind: 'supply-contract', contract: SupplyContract]
	| [id: string, kind: 'cancel-supply', outletId: number, productId: string, contractId: string]
	| [id: string, kind: 'continue-free-play']
	| [id: string, kind: 'reset-adaptation', outletId: number]
	| [id: string, kind: 'rule', rule: AutomationRule]
	| [
			id: string,
			kind: 'automated',
			scope: number | null,
			outlets: OutletEntry[],
			quotes: number[],
			checks: CompactCheck[],
	  ]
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

type CompactEvent = [
	outletId: number,
	kind: EventKind,
	cashLossCents: number,
	stock: [productId: string, quantity: number, costCents: number] | null,
	delayedContracts: string[],
];
interface ForecastEvidence {
	events?: CompactEvent[];
	supplies?: [
		contractId: string,
		dueDay: number,
		nextDay: number,
		totalCents: number,
		reason: DeliveryReason,
	][];
	economy?: EconomyVersion;
	start?: ForecastStart;
	day?: ForecastDay[];
	epoch?: ForecastEpoch;
}
export type Entry =
	CoreEntry | [id: string, kind: 'forecast', entry: CoreEntry, evidence: ForecastEvidence];

export function pack(cmd: Command, effect: Effect): Entry {
	const core = packCore(cmd, effect);
	const events =
		effect.kind === 'advance'
			? effect.events?.map((event): CompactEvent => [
					event.outletId,
					event.kind,
					event.cashLossCents,
					event.stockLoss
						? [event.stockLoss.productId, event.stockLoss.quantity, event.stockLoss.costCents]
						: null,
					event.delayedContracts,
				])
			: undefined;
	const start = effect.adaptationStart;
	const economy = effect.economyStart;
	const day = effect.kind === 'advance' ? effect.adaptation : undefined;
	const deliveries = effect.kind === 'advance' ? effect.deliveries : undefined;
	const epoch = 'forecastEpoch' in effect ? effect.forecastEpoch : undefined;
	return start || day || epoch || economy || deliveries || events
		? [
				cmd.commandId,
				'forecast',
				core,
				{
					...(start ? { start } : {}),
					...(day ? { day } : {}),
					...(epoch ? { epoch } : {}),
					...(economy === undefined ? {} : { economy }),
					...(events ? { events } : {}),
					...(deliveries
						? {
								supplies: deliveries.map(
									(d) => [d.contractId, d.dueDay, d.nextDay, d.totalCents, d.reason] as const
								),
							}
						: {}),
				},
			]
		: core;
}

export function entryCore(entry: Entry) {
	return entry[1] === 'forecast' ? entry[2] : entry;
}

function packCore(cmd: Command, effect: Effect): CoreEntry {
	if (cmd.kind === 'advertise' && effect.kind === cmd.kind)
		return [cmd.commandId, cmd.kind, effect.campaign, effect.replacedCampaignId];
	if (cmd.kind === 'supply-contract' && effect.kind === cmd.kind)
		return [cmd.commandId, cmd.kind, effect.contract];
	if (cmd.kind === 'cancel-supply' && effect.kind === cmd.kind && cmd.outletId !== null)
		return [cmd.commandId, cmd.kind, cmd.outletId, cmd.productId, effect.contractId];
	if (cmd.kind === 'continue-free-play' && effect.kind === cmd.kind)
		return [cmd.commandId, cmd.kind];
	if (cmd.kind === 'advance' && effect.kind === 'advance') {
		if (effect.outlets || effect.automation) {
			const outlets = (effect.outlets ?? [{ report: effect.report, lines: effect.lines }]).map(
				({ report, lines }) => {
					const id = 'outletId' in report ? report.outletId : 1;
					const outlet: OutletEntry = [id, report.visitors, report.buyers, lines];
					if (report.rent) outlet.push(report.rent);
					return outlet;
				}
			);
			if (effect.automation && effect.quotes)
				return [
					cmd.commandId,
					'automated',
					cmd.outletId,
					outlets,
					effect.quotes,
					effect.automation.map((check): CompactCheck => {
						const packed: CompactCheck = [
							check.ruleId,
							check.threshold,
							check.quantity,
							check.maxUnitCents,
							check.maxBudgetCents,
							check.stockBefore,
							check.totalCents,
							check.reason,
						];
						if (check.adaptive) {
							const { forecastScaled, coverageDays, targetStock, epoch } = check.adaptive;
							packed.push([forecastScaled, coverageDays, targetStock, epoch]);
						}
						return packed;
					}),
				];
			return [cmd.commandId, 'day', outlets];
		}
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
		const entry: CoreEntry = [
			cmd.commandId,
			'advance',
			effect.report.visitors,
			effect.report.buyers,
			effect.lines,
		];
		if (effect.report.rent) entry.push(effect.report.rent);
		return entry;
	}
	if (cmd.kind === 'reset-adaptation' && effect.kind === cmd.kind && cmd.outletId !== null)
		return [cmd.commandId, cmd.kind, cmd.outletId];
	if (cmd.kind === 'rule' && effect.kind === 'rule') return [cmd.commandId, 'rule', effect.rule];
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

function unpack(game: Game, entry: CoreEntry): Command {
	const common = {
		gameId: game.id,
		revision: game.revision,
		commandId: entry[0],
		outletId: game.outlets[0].id,
	};
	switch (entry[1]) {
		case 'advertise':
			return {
				...common,
				kind: entry[1],
				outletId: entry[2].outletId,
				offerId: entry[2].offerId,
				replaceCampaignId: entry[3],
			};
		case 'supply-contract': {
			const { outletId, productId, quantity } = entry[2];
			return { ...common, kind: entry[1], outletId, productId, quantity };
		}
		case 'cancel-supply':
			return { ...common, kind: entry[1], outletId: entry[2], productId: entry[3] };
		case 'continue-free-play':
			return { ...common, kind: entry[1], outletId: null };
		case 'rule': {
			const { ruleId, ...rule } = entry[2];
			return { ...common, kind: 'rule', ...rule };
		}
		case 'reset-adaptation':
			return { ...common, kind: entry[1], outletId: entry[2] };
		case 'automated':
			return { ...common, kind: 'advance', day: game.day, outletId: entry[2] };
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

function compareGame(compare: Compare, rebuilt: Game, saved: Game, legacyCompact: boolean) {
	compare('revision', rebuilt.revision, saved.revision);
	compare('day', rebuilt.day, saved.day);
	compare('campaign', rebuilt.status, saved.status);
	compare('freePlay', String(rebuilt.freePlay), String(saved.freePlay));
	if (!legacyCompact && rebuilt.revision === saved.revision)
		correction(compare, rebuilt.campaign, saved.campaign, 'campaignOutcome');
	compare('businessCents', rebuilt.businessCents, saved.businessCents);
	compare('personalCents', rebuilt.personalCents, saved.personalCents);
	compare('stage', rebuilt.stage, saved.stage);
	compare('expansionCents', rebuilt.expansionCents, saved.expansionCents);
	compare('marketingCents', rebuilt.marketingCents, saved.marketingCents);
	if (rebuilt.revision === saved.revision)
		correction(compare, rebuilt.campaigns, saved.campaigns, 'campaigns');
	correction(compare, rebuilt.rules, saved.rules, 'rules');
	if (rebuilt.revision === saved.revision)
		correction(compare, rebuilt.contracts, saved.contracts, 'contracts');
	compare('adaptFromRevision', rebuilt.adaptFromRevision, saved.adaptFromRevision);
	// Compare forecasts at the same revision; an invalid command already explains a shorter prefix.
	if (rebuilt.revision === saved.revision)
		correction(compare, rebuilt.forecasts, saved.forecasts, 'forecasts');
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
	if (Array.isArray(expected) && Array.isArray(actual)) {
		if (expected.length !== actual.length) {
			compare(field + '.length', expected.length, actual.length);
			return;
		}
		for (const [index, value] of expected.entries())
			correction(compare, value, actual[index], field + '.' + String(index));
		return;
	}
	if (record(expected) && record(actual)) {
		const expectedSize = Object.keys(expected).length;
		const actualSize = Object.keys(actual).length;
		if (expectedSize !== actualSize) {
			compare(field + '.keyCount', expectedSize, actualSize);
			return;
		}
		for (const [key, value] of Object.entries(expected))
			correction(compare, value, actual[key], field + '.' + key);
		return;
	}
	const left = diagnosticValue(expected);
	const right = diagnosticValue(actual);
	compare(field, left, left === right ? right + ' (different)' : right);
}

// Never send whole reports or malformed nested payloads back in a paged audit.
function diagnosticValue(value: unknown) {
	if (Array.isArray(value)) return 'array(' + String(value.length) + ')';
	if (record(value)) return 'object(' + String(Object.keys(value).length) + ')';
	if (typeof value === 'string' && value.length > 100)
		return 'string(' + String(value.length) + ')';
	return value === undefined ? 'missing' : JSON.stringify(value);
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

function compactObservations(game: Game, entry: CoreEntry) {
	if (entry[1] === 'day' || entry[1] === 'automated')
		return new Map(
			(entry[1] === 'day' ? entry[2] : entry[3]).map(
				([id, visitors, buyers, lines]) =>
					[id, observation(game, id, { visitors, buyers }, lines)] as const
			)
		);
	if (entry[1] !== 'advance') throw new RangeError('Invalid day');
	return observation(game, game.outlets[0].id, { visitors: entry[2], buyers: entry[3] }, entry[4]);
}

function priceObservations(day: unknown, entry: CoreEntry, compact: boolean): number[] {
	if (compact) return entry[1] === 'automated' ? entry[4] : [];
	if (!record(day) || !Object.hasOwn(day, 'quotes')) return [];
	if (!Array.isArray(day.quotes)) throw new RangeError('Invalid quotes');
	return day.quotes as number[];
}

function replay(
	saved: Game,
	history: readonly unknown[],
	compact: boolean,
	repeatId?: string,
	legacyCompact = false
) {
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
				compare(
					'rentOpeningDay',
					rentTerms(rebuilt.day, rebuilt.economyVersion).firstDay,
					saved.outlets[0].rent.firstDay
				);
			}
			const entry = entryCore(raw as Entry);
			const row = raw as JournalCommand;
			const intent = compact ? unpack(rebuilt, entry) : row.intent;
			if (!isCommand(intent)) throw new RangeError('Invalid command');
			if (legacyCompact && (intent.kind === 'supply-contract' || intent.kind === 'cancel-supply'))
				throw new RangeError('Unexpected supplier command in legacy save');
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
					: true,
				intent.kind === 'advance' ? priceObservations(row.result, entry, compact) : undefined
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
			rebuilt = activateForecasts(result.game);
		} catch {
			compare('operation.' + seq, 'valid', 'invalid');
			break;
		}
	}
	if (rebuilt.revision === saved.rentFromRevision) {
		const nextDay = rebuilt.status === 'complete' ? rebuilt.day + 1 : rebuilt.day;
		compare(
			'rentOpeningDay',
			rentTerms(nextDay, rebuilt.economyVersion).firstDay,
			saved.outlets[0].rent.firstDay
		);
	}
	compareGame(compare, rebuilt, saved, legacyCompact);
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
		(value.format !== FORMAT &&
			value.format !== 9 &&
			value.format !== 8 &&
			value.format !== 7 &&
			value.format !== 6 &&
			value.format !== 5 &&
			value.format !== 4 &&
			value.format !== 3) ||
		!Array.isArray(operations)
	)
		return null;
	const game = hydrate(state, [], false);
	if (!game) return null;
	const legacyCompact = value.format !== FORMAT && value.format !== 9 && value.format !== 8;
	const result = replay(game, operations, true, repeatId, legacyCompact);
	return {
		...result,
		game: {
			...game,
			reports: result.rebuilt.reports,
			...(legacyCompact ? { campaign: result.rebuilt.campaign } : {}),
		},
	};
}
export function decodeGuest(value: unknown, repeatId?: string) {
	const saved = inspectGuest(value, repeatId);
	return saved && saved.audit.status !== 'mismatch' ? saved : null;
}
