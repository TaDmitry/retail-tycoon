import { gameEconomy } from './economy.ts';
import { safe } from './finance.ts';
import { forecastOrder, validCoverage } from './forecast.ts';
import { isNatural, type Outlet } from './inventory.ts';
import { lineCost, purchase } from './purchase.ts';
import type { Game } from './state.ts';
import { record } from './validation.ts';

interface RuleSettings {
	mode?: 'fixed' | 'adaptive';
	coverageDays?: number;
	productId: string;
	threshold: number;
	quantity: number;
	maxUnitCents: number | null;
	maxBudgetCents: number | null;
	enabled: boolean;
}
export interface RuleIntent extends RuleSettings {
	kind: 'rule';
}
export interface AutomationRule extends RuleSettings {
	ruleId: string;
	outletId: number;
}
export const automationReasons = [
	'purchased',
	'threshold',
	'target',
	'price',
	'budget',
	'capacity',
	'funds',
	'reserve',
] as const;
export type AutomationReason = (typeof automationReasons)[number];
export interface AutomationCheck extends AutomationRule {
	adaptive?: { forecastScaled: number; coverageDays: number; targetStock: number; epoch: number };
	stockBefore: number;
	unitCents: number;
	totalCents: number;
	reason: AutomationReason;
}
export interface AutomationSummary {
	checked: number;
	purchased: number;
	skipped: number;
	totalCents: number;
	items: [outletId: number, productId: string, quantity: number, reason: AutomationReason][];
}

const maxRules = 40;
// A fixed ordinal range preserves legacy sale and rent IDs. Skips keep their slot.
export const automationOrdinalBase = -41;
function identity(outletId: number, productId: string) {
	return String(outletId) + ':' + productId;
}

function compareRules(a: AutomationRule, b: AutomationRule) {
	return (
		a.outletId - b.outletId || (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0)
	);
}

function withinLimits(rule: RuleSettings, outlet: Outlet) {
	return (
		validRuleMode(rule.mode, rule.coverageDays) &&
		isNatural(rule.threshold) &&
		rule.threshold > 0 &&
		rule.threshold <= outlet.capacity &&
		isNatural(rule.quantity) &&
		rule.quantity > 0 &&
		rule.quantity <= outlet.capacity &&
		(rule.maxUnitCents === null || (isNatural(rule.maxUnitCents) && rule.maxUnitCents > 0)) &&
		(rule.maxBudgetCents === null || (isNatural(rule.maxBudgetCents) && rule.maxBudgetCents > 0))
	);
}

export function validRuleMode(mode: unknown, coverageDays: unknown) {
	return (
		(mode === undefined && coverageDays === undefined) ||
		((mode === 'fixed' || mode === 'adaptive') && validCoverage(coverageDays))
	);
}

function ruleShape(value: unknown): value is AutomationRule {
	return (
		record(value) &&
		Object.keys(value).length === (value.mode === undefined ? 8 : 10) &&
		validRuleMode(value.mode, value.coverageDays) &&
		typeof value.ruleId === 'string' &&
		value.ruleId.length <= 44 &&
		isNatural(value.outletId) &&
		typeof value.productId === 'string' &&
		typeof value.enabled === 'boolean' &&
		isNatural(value.threshold) &&
		isNatural(value.quantity) &&
		(value.maxUnitCents === null || isNatural(value.maxUnitCents)) &&
		(value.maxBudgetCents === null || isNatural(value.maxBudgetCents))
	);
}

export function validRules(
	rules: unknown,
	outlets: readonly Outlet[],
	verify: boolean
): rules is AutomationRule[] {
	if (!Array.isArray(rules) || rules.length > maxRules) return false;
	const ids = new Set<string>();
	for (const rule of rules as unknown[]) {
		if (!ruleShape(rule)) return false;
		const outlet = outlets.find((item) => item.id === rule.outletId);
		if (!outlet?.stock.some((item) => item.productId === rule.productId)) return false;
		// A diagnostic read may inspect an inconsistent but structurally safe snapshot.
		if (
			verify &&
			(rule.ruleId !== identity(rule.outletId, rule.productId) ||
				ids.has(rule.ruleId) ||
				!withinLimits(rule, outlet))
		)
			return false;
		ids.add(rule.ruleId);
	}
	return true;
}

export function configureRule(game: Game, outlet: Outlet, intent: RuleIntent) {
	const {
		productId,
		threshold,
		quantity,
		maxUnitCents,
		maxBudgetCents,
		enabled,
		mode,
		coverageDays,
	} = intent;
	if (!outlet.stock.some((item) => item.productId === productId))
		return { error: 'product' as const };
	if (
		!withinLimits(intent, outlet) ||
		(mode !== undefined && game.revision < game.adaptFromRevision)
	)
		return { error: 'ruleError' as const };
	const ruleId = identity(outlet.id, productId);
	const rule: AutomationRule = {
		ruleId,
		outletId: outlet.id,
		productId,
		threshold,
		quantity,
		maxUnitCents,
		maxBudgetCents,
		enabled,
		...(mode === undefined ? {} : { mode, coverageDays }),
	};
	const rules = game.rules.filter((current) => current.ruleId !== ruleId);
	if (rules.length >= maxRules) return { error: 'ruleError' as const };
	rules.push(rule);
	rules.sort(compareRules);
	return { game: { ...game, rules }, effect: { kind: 'rule' as const, rule } };
}

function orderQuantity(game: Game, rule: AutomationRule, stockBefore: number) {
	if (rule.mode !== 'adaptive') return { quantity: rule.quantity };
	const { coverageDays } = rule;
	const outlet = game.forecasts.find((entry) => entry.outletId === rule.outletId);
	const product = outlet?.products.find((entry) => entry.productId === rule.productId);
	if (!outlet || !product || coverageDays === undefined)
		throw new RangeError('Missing adaptive forecast');
	const { forecastScaled } = product;
	const { quantity, targetStock } = forecastOrder(forecastScaled, coverageDays, stockBefore);
	return { quantity, adaptive: { forecastScaled, coverageDays, targetStock, epoch: outlet.epoch } };
}

function skipReason(
	rule: AutomationRule,
	stockBefore: number,
	quantity: number,
	unitCents: number,
	totalCents: number
): AutomationReason | null {
	if (stockBefore >= rule.threshold) return 'threshold';
	if (!quantity) return 'target';
	if (rule.maxUnitCents !== null && unitCents > rule.maxUnitCents) return 'price';
	if (rule.maxBudgetCents !== null && totalCents > rule.maxBudgetCents) return 'budget';
	return null;
}

// Only price observations are replay inputs. Re-evaluate thresholds, limits and receipts.
export function replenish(initial: Game, quotes?: readonly number[]) {
	const rules = initial.rules.filter((rule) => rule.enabled).sort(compareRules);
	if (quotes !== undefined && (!Array.isArray(quotes) || quotes.length !== rules.length))
		throw new RangeError('Invalid automation quotes');
	let game = initial;
	const checks: AutomationCheck[] = [];
	for (const [index, rule] of rules.entries()) {
		const { productId, outletId } = rule;
		const outlet = game.outlets.find((item) => item.id === outletId);
		const item = outlet?.stock.find((row) => row.productId === productId);
		const unitCents: unknown = quotes
			? quotes[index]
			: gameEconomy(game).catalog.find((product) => product.id === productId)?.costCents;
		if (!outlet || !item || !isNatural(unitCents) || !unitCents)
			throw new RangeError('Invalid rule input');
		const stockBefore = item.quantity;
		const order = orderQuantity(game, rule, stockBefore);
		const { quantity } = order;
		const line = { productId, quantity, unitCents };
		const totalCents = safe(lineCost(line));
		let reason = skipReason(rule, stockBefore, quantity, unitCents, totalCents);
		if (!reason) {
			const result = purchase(game, outlet, [line], quotes !== undefined);
			if ('error' in result) {
				const { error } = result;
				if (error !== 'capacity' && error !== 'funds' && error !== 'reserve')
					throw new RangeError('Invalid automatic purchase');
				reason = error;
			} else {
				game = result.game;
				reason = 'purchased';
			}
		}
		checks.push({ ...rule, ...order, stockBefore, unitCents, totalCents, reason });
	}
	return { game, checks };
}

function summarize(items: AutomationSummary['items'], totalCents: number): AutomationSummary {
	const purchased = items.filter(([, , , reason]) => reason === 'purchased').length;
	return { checked: items.length, purchased, skipped: items.length - purchased, totalCents, items };
}

export function outletSummary(checks: AutomationCheck[], outletId: number) {
	const local = checks.filter((item) => item.outletId === outletId);
	if (!local.length) return undefined;
	return summarize(
		local.map((item) => [outletId, item.productId, item.quantity, item.reason]),
		safe(
			local.reduce(
				(sum, item) => (item.reason === 'purchased' ? sum + BigInt(item.totalCents) : sum),
				0n
			)
		)
	);
}

export function networkSummary(outlets: { automation?: AutomationSummary }[]) {
	const items = outlets.flatMap((outlet) => outlet.automation?.items ?? []);
	if (!items.length) return undefined;
	return summarize(
		items,
		safe(outlets.reduce((sum, outlet) => sum + BigInt(outlet.automation?.totalCents ?? 0), 0n))
	);
}

export function validSummary(
	value: unknown,
	outletId: number,
	products: readonly { id: string }[],
	capacity: number
): value is AutomationSummary {
	if (
		!record(value) ||
		Object.keys(value).length !== 5 ||
		!Array.isArray(value.items) ||
		!value.items.length ||
		value.items.length > products.length ||
		!isNatural(value.totalCents)
	)
		return false;
	let previous = '',
		purchased = 0,
		units = 0;
	for (const row of value.items as unknown[]) {
		if (
			!Array.isArray(row) ||
			row.length !== 4 ||
			row[0] !== outletId ||
			typeof row[1] !== 'string' ||
			row[1] <= previous ||
			!products.some((product) => product.id === row[1]) ||
			!isNatural(row[2]) ||
			(row[3] === 'purchased' && (!row[2] || row[2] > capacity)) ||
			(row[3] === 'target' ? row[2] !== 0 : row[3] !== 'threshold' && !row[2]) ||
			!automationReasons.some((reason) => reason === row[3])
		)
			return false;
		previous = row[1];
		if (row[3] === 'purchased') {
			purchased++;
			units += row[2];
		}
	}
	return (
		value.checked === value.items.length &&
		value.purchased === purchased &&
		value.skipped === value.items.length - purchased &&
		units <= capacity &&
		(purchased ? value.totalCents >= units : value.totalCents === 0)
	);
}
