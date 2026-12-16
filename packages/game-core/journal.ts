import { type AutomationCheck, automationOrdinalBase } from './automation.ts';
import { catalog } from './catalog.ts';
import { type EventKind, eventOrdinalBase, type GameEvent } from './events.ts';
import { availableBusiness, reservedRent, withdrawalLimit } from './finance.ts';
import { type ForecastEpoch, initialForecast } from './forecast.ts';
import type { Reconciliation, VerifiedCommand } from './history.ts';
import { outletRules, type OutletType } from './inventory.ts';
import type { MarketingOfferId } from './marketing.ts';
import { type Game, uuid, version } from './state.ts';
import { type SupplierId, type SupplyDelivery, supplyOrdinalBase } from './suppliers.ts';

export const operationNames = {
	'buy': { ru: 'Закупка товара', en: 'Stock purchase' },
	'marketing': { ru: 'Реклама', en: 'Advertising' },
	'event-loss': { ru: 'Потери от события', en: 'Event loss' },
	'sale': { ru: 'Продажа товара', en: 'Product sale' },
	'price': { ru: 'Изменение цены', en: 'Price change' },
	'rent': { ru: 'Оплата аренды', en: 'Rent payment' },
	'unpaid': { ru: 'Неоплаченная аренда', en: 'Unpaid rent' },
	'withdraw': { ru: 'Личный вывод', en: 'Personal withdrawal' },
	'upgrade': { ru: 'Улучшение ларька', en: 'Kiosk upgrade' },
	'open': { ru: 'Открытие магазина', en: 'Store opening' },
	'advance': { ru: 'Проведение дня', en: 'Day closing' },
} as const;
export type OperationType = keyof typeof operationNames;
export const operationTypes = Object.keys(operationNames) as OperationType[];
export const sourceByType = {
	'buy': 'manual',
	'marketing': 'marketing',
	'event-loss': 'event',
	'price': 'manual',
	'withdraw': 'manual',
	'upgrade': 'manual',
	'open': 'manual',
	'sale': 'simulation',
	'advance': 'simulation',
	'rent': 'contract',
	'unpaid': 'contract',
} as const;
export const contributionFields = [
	'revenue',
	'costOfGoods',
	'operating',
	'expansion',
	'inflow',
	'outflow',
	'purchased',
	'rent',
	'withdrawn',
	'purchases',
] as const;
export type Contribution = Record<(typeof contributionFields)[number], number>;
type Totals = Record<keyof Contribution, string>;
export interface FinanceTotals extends Totals {
	gross: string;
	net: string;
	average: string | null;
}
export interface Operation extends Partial<Contribution> {
	id: string;
	commandId: string;
	revision: number;
	order: number;
	day: number;
	outletId: number | null;
	type: OperationType;
	source?: 'automation' | 'contract' | 'marketing' | 'event';
	campaignId?: string;
	offerId?: MarketingOfferId;
	eventKind?: EventKind;
	contractId?: string;
	supplierId?: SupplierId;
	ruleId?: string;
	productId?: string;
	quantity?: number;
	unitCents?: number;
	previousCents?: number;
	inventoryQuantity?: number;
	inventoryCents?: number;
	requiredCents?: number;
	balanceCents?: number;
}

export const pageSize = 25;
export interface FinanceFilter {
	from: number;
	to: number;
	scope: 'all' | 'business' | number;
	type: 'all' | OperationType;
	query: string;
	order: 'newest' | 'oldest';
	page: number;
}
export const defaultFilter: FinanceFilter = {
	from: 1,
	to: 365,
	scope: 'all',
	type: 'all',
	query: '',
	order: 'newest',
	page: 1,
};
export interface FinanceView {
	version: string;
	current: ReturnType<typeof currentFinances> | null;
	total: FinanceTotals | null;
	period: FinanceTotals | null;
	filtered: FinanceTotals | null;
	count: number;
	operations: Operation[];
	audit: Reconciliation;
}

export function searchTerms(query: string) {
	const term = query.trim().toLowerCase();
	const exactId = uuid.test(term.slice(0, 36)) && /^:-?[1-9]\d*$/u.test(term.slice(36));
	return {
		term,
		exactId,
		products: catalog
			.filter(
				(product) =>
					product.id.includes(term) ||
					Object.values(product.name).some((name) => name.toLowerCase().includes(term))
			)
			.map((product) => product.id),
		types: operationTypes.filter((type) =>
			Object.values(operationNames[type]).some((label) => label.toLowerCase().includes(term))
		),
	};
}

const zeroContribution = Object.fromEntries(
	contributionFields.map((field) => [field, 0])
) as Contribution;

export function operationRows({
	commandId,
	day,
	revision,
	outletId,
	intent,
	result,
}: VerifiedCommand): Operation[] {
	const row = (type: OperationType, order: number, scope = outletId): Operation => ({
		...zeroContribution,
		id: commandId + ':' + String(order),
		commandId,
		revision,
		day,
		outletId: scope,
		type,
		order,
	});
	if (intent.kind === 'buy' && result.kind === 'buy')
		return intent.lines.map(({ productId, quantity, unitCents }, index) => {
			const cost = Number(BigInt(quantity) * BigInt(unitCents));
			return {
				...row('buy', index + 1),
				productId,
				quantity,
				unitCents,
				inventoryQuantity: quantity,
				inventoryCents: cost,
				outflow: cost,
				purchased: cost,
			};
		});
	if (intent.kind === 'price' && result.kind === 'price')
		return [
			{
				...row('price', 1),
				productId: intent.productId,
				unitCents: intent.retailCents,
				previousCents: result.previousCents,
			},
		];
	if (result.kind === 'advertise') {
		const { costCents, campaignId, offerId } = result.campaign;
		return [
			{
				...row('marketing', 1),
				source: 'marketing',
				campaignId,
				offerId,
				operating: costCents,
				outflow: costCents,
			},
		];
	}
	if (result.kind === 'withdraw')
		return [{ ...row('withdraw', 1), outflow: result.amountCents, withdrawn: result.amountCents }];
	if (result.kind === 'open' || result.kind === 'upgrade')
		return [{ ...row(result.kind, 1), outflow: result.amountCents, expansion: result.amountCents }];
	if (result.kind === 'advance') {
		const outlets = result.outlets?.map(({ report, lines }) => ({
			report,
			lines,
			id: report.outletId,
		})) ?? [{ report: result.report, lines: result.lines, id: outletId ?? 1 }];
		let offset = 0;
		const operations: Operation[] = [];
		for (const [index, event] of (result.events ?? []).entries()) {
			const { outletId, kind: eventKind, cashLossCents, stockLoss } = event;
			if (!cashLossCents && !stockLoss) continue;
			operations.push({
				...row('event-loss', eventOrdinalBase + index + 1, outletId),
				source: 'event',
				eventKind,
				operating: cashLossCents + (stockLoss?.costCents ?? 0),
				outflow: cashLossCents,
				...(stockLoss
					? {
							productId: stockLoss.productId,
							quantity: stockLoss.quantity,
							inventoryQuantity: -stockLoss.quantity,
							inventoryCents: stockLoss.costCents === 0 ? 0 : -stockLoss.costCents,
						}
					: {}),
			});
		}
		for (const [index, delivery] of (result.deliveries ?? []).entries()) {
			if (delivery.reason !== 'purchased') continue;
			const { supplierId, contractId, outletId, productId, quantity, unitCents, totalCents } =
				delivery;
			operations.push({
				...row('buy', supplyOrdinalBase + index + 1, outletId),
				source: 'contract',
				supplierId,
				contractId,
				productId,
				quantity,
				unitCents,
				inventoryQuantity: quantity,
				inventoryCents: totalCents,
				outflow: totalCents,
				purchased: totalCents,
			});
		}
		for (const [index, check] of (result.automation ?? []).entries()) {
			if (check.reason !== 'purchased') continue;
			const { outletId, ruleId, productId, quantity, unitCents, totalCents } = check;
			operations.push({
				...row('buy', automationOrdinalBase + index + 1, outletId),
				source: 'automation',
				ruleId,
				productId,
				quantity,
				unitCents,
				inventoryQuantity: quantity,
				inventoryCents: totalCents,
				outflow: totalCents,
				purchased: totalCents,
			});
		}
		for (const { lines, id } of outlets) {
			const sales = lines.flatMap(([productId, , quantity, unitCents, costOfGoods], index) => {
				if (!quantity) return [];
				const revenue = Number(BigInt(quantity) * BigInt(unitCents));
				return [
					{
						...row('sale', offset + index + 1, id),
						productId,
						quantity,
						unitCents,
						inventoryQuantity: -quantity,
						inventoryCents: -costOfGoods,
						revenue,
						inflow: revenue,
						costOfGoods,
					},
				];
			});
			offset += lines.length;
			operations.push(...sales);
		}
		for (const [index, { report, id }] of outlets.entries()) {
			const order = offset + index * 2 + 1;
			if (report.rent) {
				const { amountCents, balanceCents, status } = report.rent;
				const paid = status === 'paid' ? amountCents : 0;
				operations.push({
					...row(status === 'paid' ? 'rent' : 'unpaid', order, id),
					requiredCents: amountCents,
					balanceCents,
					outflow: paid,
					rent: paid,
					operating: paid,
				});
			}
			operations.push({ ...row('advance', order + 1, id), purchases: report.purchases });
		}
		return operations;
	}
	return [];
}

export function finishTotals(totals: Totals): FinanceTotals {
	const revenue = BigInt(totals.revenue);
	const gross = revenue - BigInt(totals.costOfGoods);
	const purchases = BigInt(totals.purchases);
	return {
		...totals,
		gross: String(gross),
		net: String(gross - BigInt(totals.operating) - BigInt(totals.expansion)),
		average: purchases > 0n ? String((revenue + purchases / 2n) / purchases) : null,
	};
}
export function sumOperations(operations: Operation[]) {
	const totals = Object.fromEntries(
		contributionFields.map((field) => [
			field,
			String(operations.reduce((total, row) => total + BigInt(row[field] ?? 0), 0n)),
		])
	) as Totals;
	return finishTotals(totals);
}
export function currentFinances(game: Game) {
	const inventory = game.outlets
		.flatMap((outlet) => outlet.stock)
		.reduce((sum, row) => sum + BigInt(row.totalCostCents), 0n);
	return {
		business: String(game.businessCents),
		personal: String(game.personalCents),
		reserved: String(reservedRent(game)),
		available: String(availableBusiness(game)),
		inventory: String(inventory),
		capital: String(inventory + BigInt(game.businessCents)),
		limit: String(withdrawalLimit(game)),
		nextRent: reservedRent(game)
			? Math.min(...game.outlets.map((outlet) => outlet.rent.nextDay))
			: null,
	};
}
export function localFinance(
	game: Game,
	commands: VerifiedCommand[],
	audit: Reconciliation,
	filter: FinanceFilter
): FinanceView {
	const ops = commands.flatMap(operationRows);
	const period = ops.filter(
		(row) =>
			row.day >= filter.from &&
			row.day <= filter.to &&
			(filter.scope === 'all' ||
				row.outletId === (filter.scope === 'business' ? null : filter.scope))
	);
	const { term, products, types, exactId } = searchTerms(filter.query);
	const filtered = period.filter(
		(row) =>
			(filter.type === 'all' || filter.type === row.type) &&
			(!term ||
				(exactId ? row.id === term : row.id.toLowerCase().includes(term)) ||
				types.includes(row.type) ||
				(row.productId !== undefined && products.includes(row.productId)))
	);
	if (filter.order === 'newest') filtered.reverse();
	const offset = (filter.page - 1) * pageSize;
	const verified = audit.status === 'balanced' || audit.status === 'limited';
	return {
		version: game.id + ':' + String(game.revision),
		current: verified ? currentFinances(game) : null,
		total: verified ? sumOperations(ops) : null,
		period: verified ? sumOperations(period) : null,
		filtered: verified ? sumOperations(filtered) : null,
		count: filtered.length,
		operations: filtered.slice(offset, offset + pageSize),
		audit,
	};
}

export interface AutomationFilter {
	scope: 'all' | number;
	result: 'all' | 'purchased' | 'skipped';
	page: number;
}
export const defaultAutomationFilter: AutomationFilter = { scope: 'all', result: 'all', page: 1 };
export interface AutomationEntry extends AutomationCheck {
	id: string;
	commandId: string;
	day: number;
	operationId: string | null;
}
export interface AutomationView {
	version: string;
	audit: Reconciliation;
	count: number;
	entries: AutomationEntry[];
}

function automationEntry(
	gameId: string,
	commandId: string,
	day: number,
	check: AutomationCheck,
	index: number
): AutomationEntry {
	return {
		...check,
		id: [gameId, day, check.ruleId].join(':'),
		day,
		commandId,
		operationId:
			check.reason === 'purchased'
				? commandId + ':' + String(automationOrdinalBase + index + 1)
				: null,
	};
}

export function localAutomation(
	game: Game,
	commands: VerifiedCommand[],
	audit: Reconciliation,
	filter: AutomationFilter
): AutomationView {
	const offset = (filter.page - 1) * pageSize;
	const entries: AutomationEntry[] = [];
	let count = 0;
	// Newest days first; within a day keep execution order even after filtering.
	for (const { result, commandId, day } of commands.toReversed()) {
		if (result.kind !== 'advance' || !result.automation) continue;
		for (const [index, check] of result.automation.entries()) {
			const purchased = check.reason === 'purchased';
			if (filter.scope !== 'all' && filter.scope !== check.outletId) continue;
			if (filter.result !== 'all' && filter.result !== (purchased ? 'purchased' : 'skipped'))
				continue;
			if (count >= offset && entries.length < pageSize) {
				entries.push(automationEntry(game.id, commandId, day, check, index));
			}
			count++;
		}
	}
	return { version: version(game), audit, count, entries };
}

export interface AdaptationFilter {
	outletId: number;
	productId: string;
	page: number;
}
interface AdaptationBase {
	id: string;
	commandId: string;
	day: number;
	outletId: number;
	productId: string;
	epoch: number;
	outletType: OutletType;
	initialScaled: number;
}
type EpochEvent = 'start' | 'reset' | 'upgrade' | 'open';
export type AdaptationEntry = AdaptationBase &
	(
		| { type: EpochEvent }
		| {
				type: 'observation';
				previousScaled: number;
				nextScaled: number;
				demand: number;
				sold: number;
				unmet: number;
				source: 'potential-demand';
				decision: AutomationEntry | null;
		  }
	);
export interface AdaptationView {
	version: string;
	audit: Reconciliation;
	count: number;
	entries: AdaptationEntry[];
}

export function localAdaptation(
	game: Game,
	commands: VerifiedCommand[],
	audit: Reconciliation,
	filter: AdaptationFilter
): AdaptationView {
	const { outletId, productId, page } = filter;
	const offset = (page - 1) * pageSize;
	let count = 0;
	const entries: AdaptationEntry[] = [];
	function append(make: () => AdaptationEntry) {
		if (count >= offset && entries.length < pageSize) entries.push(make());
		count++;
	}
	const outlet = game.outlets.find((item) => item.id === outletId);
	const origin = commands.find(({ result }) => result.adaptationStart)?.result.adaptationStart;
	if (origin && outlet?.stock.some((item) => item.productId === productId)) {
		for (let i = commands.length - 1; i >= 0; i--) {
			const command = commands[i];
			if (!command) continue;
			const { result, commandId, day } = command;
			const id = (type: AdaptationEntry['type']) =>
				[commandId, outletId, productId, type].join(':');
			const base = (
				type: AdaptationEntry['type'],
				{ outletType, epoch }: Pick<ForecastEpoch, 'outletType' | 'epoch'>
			) => {
				return {
					id: id(type),
					commandId,
					day,
					outletId,
					productId,
					epoch,
					outletType,
					initialScaled: initialForecast(origin.basis, outletType, productId),
				};
			};
			const event = (type: EpochEvent, epoch: ForecastEpoch) => {
				if (!outletRules[epoch.outletType].products.some((item) => item.id === productId)) return;
				append(() => ({ ...base(type, epoch), type }));
			};
			if (result.kind === 'advance') {
				const tick = result.adaptation?.find((item) => item.outletId === outletId);
				const lines = result.outlets
					? result.outlets.find((item) => item.report.outletId === outletId)?.lines
					: result.lines;
				const index = lines?.findIndex((line) => line[0] === productId) ?? -1;
				const changed = tick?.updates[index],
					line = lines?.[index];
				if (tick && changed && line) {
					append(() => {
						const [previousScaled, nextScaled] = changed;
						const [, demand, sold] = line;
						const checkIndex =
							result.automation?.findIndex(
								(check) =>
									check.outletId === outletId && check.productId === productId && check.adaptive
							) ?? -1;
						const check = result.automation?.[checkIndex];
						return {
							...base('observation', tick),
							type: 'observation',
							previousScaled,
							nextScaled,
							demand,
							sold,
							unmet: demand - sold,
							source: 'potential-demand',
							decision: check ? automationEntry(game.id, commandId, day, check, checkIndex) : null,
						};
					});
				}
			} else if (
				(result.kind === 'reset-adaptation' ||
					result.kind === 'upgrade' ||
					result.kind === 'open') &&
				result.forecastEpoch?.outletId === outletId
			) {
				event(result.kind === 'reset-adaptation' ? 'reset' : result.kind, result.forecastEpoch);
			}
			const start = result.adaptationStart?.epochs.find((item) => item.outletId === outletId);
			if (start) event('start', start);
		}
	}
	return { version: version(game), audit, count, entries };
}

export interface SupplyFilter {
	scope: 'all' | number;
	result: 'all' | 'purchased' | 'skipped';
	page: number;
}
export const defaultSupplyFilter: SupplyFilter = { scope: 'all', result: 'all', page: 1 };
export interface SupplyEntry extends SupplyDelivery {
	id: string;
	commandId: string;
	day: number;
	operationId: string | null;
}
export interface SupplyView {
	version: string;
	audit: Reconciliation;
	count: number;
	entries: SupplyEntry[];
}

export function localSupplies(
	game: Game,
	commands: VerifiedCommand[],
	audit: Reconciliation,
	filter: SupplyFilter
): SupplyView {
	const offset = (filter.page - 1) * pageSize;
	let count = 0;
	const entries: SupplyEntry[] = [];
	for (const { result, commandId, day } of commands.toReversed()) {
		if (result.kind !== 'advance' || !result.deliveries) continue;
		for (const [index, delivery] of result.deliveries.entries()) {
			const purchased = delivery.reason === 'purchased';
			if (filter.scope !== 'all' && delivery.outletId !== filter.scope) continue;
			if (filter.result !== 'all' && filter.result !== (purchased ? 'purchased' : 'skipped'))
				continue;
			if (count >= offset && entries.length < pageSize)
				entries.push({
					...delivery,
					id: [game.id, day, delivery.contractId].join(':'),
					commandId,
					day,
					operationId: purchased ? commandId + ':' + String(supplyOrdinalBase + index + 1) : null,
				});
			count++;
		}
	}
	return { version: version(game), audit, count, entries };
}

export interface EventFilter {
	scope: 'all' | number;
	page: number;
}
export const defaultEventFilter: EventFilter = { scope: 'all', page: 1 };
export interface EventEntry extends GameEvent {
	id: string;
	day: number;
	commandId: string;
	operationId: string | null;
}
export interface EventView {
	version: string;
	audit: Reconciliation;
	count: number;
	entries: EventEntry[];
}
export function localEvents(
	game: Game,
	commands: VerifiedCommand[],
	audit: Reconciliation,
	filter: EventFilter
): EventView {
	const offset = (filter.page - 1) * pageSize;
	const entries: EventEntry[] = [];
	let count = 0;
	for (const { result, day, commandId } of commands.toReversed()) {
		if (result.kind !== 'advance' || !result.events) continue;
		for (const [index, event] of result.events.entries()) {
			if (filter.scope !== 'all' && event.outletId !== filter.scope) continue;
			if (count >= offset && entries.length < pageSize)
				entries.push({
					...event,
					id: [game.id, day, event.outletId, event.kind].join(':'),
					day,
					commandId,
					operationId:
						event.cashLossCents || event.stockLoss
							? commandId + ':' + String(eventOrdinalBase + index + 1)
							: null,
				});
			count++;
		}
	}
	return { version: version(game), audit, count, entries };
}
