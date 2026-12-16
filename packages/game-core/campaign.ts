import { gameEconomy } from './economy.ts';
import { confirmedProfit, safe } from './finance.ts';
import { isNatural } from './inventory.ts';
import type { Game } from './state.ts';
import { record } from './validation.ts';

export interface CampaignOutcome {
	result: 'won' | 'lost' | 'bankrupt';
	day: number;
	stage: Game['stage'];
	businessCents: number;
	inventoryCents: number;
	capitalCents: number;
	profitCents: string;
	personalCents: number;
	commandCount: number;
}

export function finishedCampaign(game: Game): CampaignOutcome | null {
	if (game.status === 'active' || game.freePlay || game.reports.at(-1)?.day !== game.day)
		return null;
	const inventoryCents = safe(
		game.outlets.reduce(
			(total, outlet) => outlet.stock.reduce((sum, row) => sum + BigInt(row.totalCostCents), total),
			0n
		)
	);
	const capitalCents = safe(BigInt(game.businessCents) + BigInt(inventoryCents));
	const won = game.stage === 'chain' && capitalCents >= gameEconomy(game).targetCapitalCents;
	return {
		result: game.status === 'bankrupt' ? 'bankrupt' : won ? 'won' : 'lost',
		day: game.day,
		stage: game.stage,
		businessCents: game.businessCents,
		inventoryCents,
		capitalCents,
		profitCents: String(confirmedProfit(game)),
		personalCents: game.personalCents,
		commandCount: game.revision - (game.opening?.revision ?? 1),
	};
}

export function validCampaign(value: unknown, game: Game): value is CampaignOutcome | null {
	return (
		value === null ||
		(record(value) &&
			Object.keys(value).length === 9 &&
			(value.result === 'won' || value.result === 'lost' || value.result === 'bankrupt') &&
			(value.stage === 'kiosk' || value.stage === 'store' || value.stage === 'chain') &&
			isNatural(value.day) &&
			value.day > 0 &&
			value.day <= game.start.campaignDays &&
			(value.result === 'bankrupt' || value.day === game.start.campaignDays) &&
			isNatural(value.businessCents) &&
			isNatural(value.inventoryCents) &&
			isNatural(value.capitalCents) &&
			BigInt(value.businessCents) + BigInt(value.inventoryCents) === BigInt(value.capitalCents) &&
			typeof value.profitCents === 'string' &&
			/^(?:0|-?[1-9][0-9]{0,19})$/u.test(value.profitCents) &&
			isNatural(value.personalCents) &&
			isNatural(value.commandCount) &&
			value.commandCount > 0)
	);
}
