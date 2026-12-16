import {
	type AutomationRule,
	configureRule,
	type RuleIntent,
	validRuleMode,
	validRules,
} from './automation.ts';
import { finishedCampaign } from './campaign.ts';
import {
	economy,
	type EconomyVersion,
	environmentEconomyVersion,
	gameEconomy,
	legacyEconomyVersion,
	maxGameDay,
} from './economy.ts';
import { availableBusiness, capital, safe, withdrawalLimit } from './finance.ts';
import {
	epochSummary,
	type ForecastEpoch,
	type ForecastStart,
	renewForecasts,
} from './forecast.ts';
import { isNatural, type Stock } from './inventory.ts';
import {
	type AdCampaign,
	expireAds,
	isMarketingOfferId,
	type MarketingOfferId,
	startAd,
	validCampaigns,
} from './marketing.ts';
import { develop, type Development } from './progression.ts';
import { type Line, purchase, withStock } from './purchase.ts';
import { type DayEffect, type Observation, settle, validNewReport } from './simulation.ts';
import { type Game, record, type TradingOutlet, uuid } from './state.ts';
import { cancelSupply, contractSupply, type SupplyContract, validContracts } from './suppliers.ts';

export { freeSpace, type Line, lineCost, quote } from './purchase.ts';
export const MAX_PRICE_CENTS = economy(legacyEconomyVersion).maxRetailCents;
export type Intent =
	| RuleIntent
	| { kind: 'advertise'; offerId: MarketingOfferId; replaceCampaignId: string | null }
	| { kind: 'continue-free-play' }
	| { kind: 'supply-contract'; productId: string; quantity: number }
	| { kind: 'cancel-supply'; productId: string }
	| { kind: 'reset-adaptation' }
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
export type Effect = (
	| { kind: 'advertise'; campaign: AdCampaign; replacedCampaignId: string | null }
	| { kind: 'reset-adaptation'; forecastEpoch: ForecastEpoch }
	| { kind: 'continue-free-play' }
	| { kind: 'supply-contract'; contract: SupplyContract }
	| { kind: 'cancel-supply'; contractId: string }
	| DayEffect
	| { kind: 'rule'; rule: AutomationRule }
	| { kind: 'buy'; cashCents: number; stockCents: number; quantity: number }
	| { kind: 'price'; previousCents: number }
	| { kind: 'withdraw' | Development; amountCents: number; forecastEpoch?: ForecastEpoch }
) & { adaptationStart?: ForecastStart; economyStart?: EconomyVersion };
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
	'ruleError',
	'campaign',
	'campaignChanged',
	'marketingUnavailable',
	'supplyExists',
	'supplyMissing',
	'supplyHorizon',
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
			? value.kind !== 'withdraw' && value.kind !== 'advance' && value.kind !== 'continue-free-play'
			: value.kind === 'withdraw' ||
				value.kind === 'continue-free-play' ||
				!isNatural(value.outletId) ||
				!value.outletId)
	)
		return false;
	const size = Object.keys(value).length;
	if (value.kind === 'advertise')
		return (
			size === 7 &&
			isMarketingOfferId(value.offerId) &&
			(value.replaceCampaignId === null ||
				(typeof value.replaceCampaignId === 'string' && uuid.test(value.replaceCampaignId)))
		);
	if (value.kind === 'continue-free-play') return size === 5;
	if (value.kind === 'supply-contract')
		return size === 7 && productKey(value.productId) && typeof value.quantity === 'number';
	if (value.kind === 'cancel-supply') return size === 6 && productKey(value.productId);
	if (value.kind === 'rule')
		return (
			(value.mode === undefined ? size === 11 : size === 13) &&
			validRuleMode(value.mode, value.coverageDays) &&
			productKey(value.productId) &&
			typeof value.threshold === 'number' &&
			typeof value.quantity === 'number' &&
			(value.maxUnitCents === null || typeof value.maxUnitCents === 'number') &&
			(value.maxBudgetCents === null || typeof value.maxBudgetCents === 'number') &&
			typeof value.enabled === 'boolean'
		);
	if (value.kind === 'withdraw') return size === 6 && typeof value.amountCents === 'number';
	if (value.kind === 'upgrade' || value.kind === 'open' || value.kind === 'reset-adaptation')
		return size === 5;
	if (value.kind === 'advance') return size === 6 && isNatural(value.day) && value.day > 0;
	if (value.kind === 'buy')
		return (
			size === 6 &&
			Array.isArray(value.lines) &&
			value.lines.length <= Math.max(economy(1).catalog.length, economy(2).catalog.length) &&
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
	if (!isNatural(retailCents) || !retailCents || retailCents > gameEconomy(game).maxRetailCents)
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
	historical: boolean | Observation | ReadonlyMap<number, Observation> = false,
	quotes?: readonly number[]
): Outcome {
	if (game.id !== cmd.gameId || game.revision !== cmd.revision) return { error: 'changed' };
	if (!isCommand(cmd)) return { error: 'changed' };
	if (
		!validRules(game.rules, game.outlets, true) ||
		!validContracts(game.contracts, game) ||
		!validCampaigns(game.campaigns, game)
	)
		return { error: 'inconsistent' };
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
	if (game.status === 'complete' && cmd.kind !== 'continue-free-play') return { error: 'finished' };
	if (cmd.kind === 'advance' && cmd.day !== game.day) return { error: 'changed' };
	if (cmd.kind === 'advance' && game.day >= maxGameDay) return { error: 'overflow' };
	try {
		let result: Outcome;
		switch (cmd.kind) {
			case 'advertise':
				if (game.economyVersion !== environmentEconomyVersion)
					return { error: 'marketingUnavailable' };
				if (!outlet) return { error: 'product' };
				result = startAd(game, cmd.commandId, outlet.id, cmd.offerId, cmd.replaceCampaignId);
				break;
			case 'continue-free-play':
				if (game.status !== 'complete' || !game.campaign || game.freePlay)
					return { error: 'campaign' };
				result = {
					game: expireAds(
						{ ...game, day: game.day + 1, status: 'active', freePlay: true },
						game.day + 1
					),
					effect: { kind: cmd.kind },
				};
				break;
			case 'supply-contract':
				if (!outlet) return { error: 'product' };
				result = contractSupply(game, cmd.commandId, outlet.id, cmd.productId, cmd.quantity);
				break;
			case 'cancel-supply':
				if (!outlet) return { error: 'product' };
				result = cancelSupply(game, outlet.id, cmd.productId);
				break;
			case 'advance':
				result = settle(game, typeof historical === 'object' ? historical : undefined, quotes);
				break;
			case 'reset-adaptation': {
				if (!outlet) return { error: 'product' };
				if (game.revision < game.adaptFromRevision) return { error: 'ruleError' };
				const { forecasts, forecastEpoch } = renewForecasts(game, outlet);
				result = {
					game: { ...game, forecasts },
					effect: { kind: 'reset-adaptation', forecastEpoch },
				};
				break;
			}
			case 'rule':
				if (!outlet) return { error: 'product' };
				result = configureRule(game, outlet, cmd);
				break;
			case 'upgrade':
			case 'open':
				result = develop(game, cmd.kind, cmd.outletId);
				if (
					!('error' in result) &&
					(result.effect.kind === 'upgrade' || result.effect.kind === 'open') &&
					game.revision >= game.adaptFromRevision
				) {
					const outlet = result.game.outlets.find((item) => item.id === cmd.outletId);
					if (!outlet) return { error: 'development' };
					const { forecasts, forecastEpoch } = renewForecasts(result.game, outlet);
					result.game.forecasts = forecasts;
					result.effect.forecastEpoch = forecastEpoch;
				}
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
		if (
			cmd.kind === 'advance' &&
			!validNewReport(result.game.reports, result.game.economyVersion, result.game.freePlay)
		)
			return { error: 'overflow' };
		capital(
			result.game.businessCents,
			result.game.outlets.flatMap((item) => item.stock)
		);
		if (game.revision === game.adaptFromRevision) {
			if (!game.forecasts.length) return { error: 'inconsistent' };
			result.effect.adaptationStart = {
				basis: game.forecastBasis,
				epochs: game.forecasts.map(epochSummary),
			};
		}
		result.game.revision = safe(BigInt(game.revision) + 1n);
		result.game.campaign ??= finishedCampaign(result.game);
		if (game.revision === 1 && game.economyVersion !== legacyEconomyVersion)
			result.effect.economyStart = game.economyVersion;
		return result;
	} catch (error) {
		if (error instanceof RangeError) return { error: 'overflow' };
		throw error;
	}
}
