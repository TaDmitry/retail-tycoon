import { maxGameDay } from './economy.ts';
import { availableBusiness, safe } from './finance.ts';
import { isNatural } from './inventory.ts';
import type { Game } from './state.ts';
import { matches, record, uuid } from './validation.ts';

// Historical rules 1. New prices or durations need a new rules version.
export const marketingOffers = {
	leaflets: {
		costCents: 10_000,
		boostBps: 1000,
		durationDays: 30,
		name: { ru: 'Листовки', en: 'Leaflets' },
	},
	online: {
		costCents: 30_000,
		boostBps: 2500,
		durationDays: 30,
		name: { ru: 'Интернет-реклама', en: 'Online ad' },
	},
	outdoor: {
		costCents: 50_000,
		boostBps: 4000,
		durationDays: 30,
		name: { ru: 'Наружная реклама', en: 'Outdoor ad' },
	},
	combined: {
		costCents: 100_000,
		boostBps: 6000,
		durationDays: 30,
		name: { ru: 'Комплексная кампания', en: 'Combined campaign' },
	},
} as const;
export type MarketingOfferId = keyof typeof marketingOffers;

export interface AdCampaign {
	campaignId: string;
	outletId: number;
	offerId: MarketingOfferId;
	costCents: number;
	boostBps: number;
	startDay: number;
	endDay: number;
	rulesVersion: 1;
}

export function isMarketingOfferId(input: unknown): input is MarketingOfferId {
	return typeof input === 'string' && Object.hasOwn(marketingOffers, input);
}

export function activeAd(game: Pick<Game, 'campaigns' | 'day'>, outletId: number) {
	return game.campaigns?.find(
		(ad) => ad.outletId === outletId && ad.startDay <= game.day && ad.endDay >= game.day
	);
}

export function expireAds(game: Game, day: number): Game {
	if (!game.campaigns) return game;
	const { campaigns, ...rest } = game;
	const current = campaigns.filter((campaign) => campaign.endDay >= day);
	return current.length ? { ...rest, campaigns: current } : rest;
}

function campaignTerms(
	campaignId: string,
	outletId: number,
	offerId: MarketingOfferId,
	startDay: number
): AdCampaign {
	const { costCents, boostBps, durationDays } = marketingOffers[offerId];
	return {
		campaignId,
		outletId,
		offerId,
		costCents,
		boostBps,
		startDay,
		endDay: startDay + durationDays - 1,
		rulesVersion: 1,
	};
}

export function startAd(
	game: Game,
	campaignId: string,
	outletId: number,
	offerId: MarketingOfferId,
	replaceCampaignId: string | null
) {
	if (!game.outlets.some((outlet) => outlet.id === outletId)) return { error: 'product' as const };
	const active = activeAd(game, outletId);
	if ((active?.campaignId ?? null) !== replaceCampaignId)
		return { error: 'campaignChanged' as const };
	if (game.day >= maxGameDay) return { error: 'finished' as const };
	const campaign = campaignTerms(campaignId, outletId, offerId, game.day);
	const { costCents } = campaign;
	if (costCents > game.businessCents) return { error: 'funds' as const };
	if (costCents > availableBusiness(game)) return { error: 'reserve' as const };
	return {
		game: {
			...game,
			businessCents: game.businessCents - costCents,
			marketingCents: safe(BigInt(game.marketingCents) + BigInt(costCents)),
			campaigns: [
				...(game.campaigns ?? []).filter((item) => item.outletId !== outletId),
				campaign,
			].sort((a, b) => a.outletId - b.outletId),
		},
		effect: { kind: 'advertise' as const, campaign, replacedCampaignId: replaceCampaignId },
	};
}

export function validCampaigns(input: unknown, game: Game): input is AdCampaign[] | undefined {
	if (input === undefined) return true;
	if (!Array.isArray(input) || !input.length || input.length > game.outlets.length) return false;
	const seen = new Set<number>();
	const ids = new Set<string>();
	for (const item of input as unknown[]) {
		if (
			!record(item) ||
			typeof item.campaignId !== 'string' ||
			!uuid.test(item.campaignId) ||
			ids.has(item.campaignId) ||
			!isNatural(item.outletId) ||
			!isMarketingOfferId(item.offerId) ||
			!isNatural(item.startDay) ||
			!item.startDay ||
			item.startDay > game.day ||
			seen.has(item.outletId) ||
			!game.outlets.some((outlet) => outlet.id === item.outletId)
		)
			return false;
		const expected = campaignTerms(item.campaignId, item.outletId, item.offerId, item.startDay);
		if (expected.endDay < game.day || !matches(item, expected)) return false;
		seen.add(item.outletId);
		ids.add(item.campaignId);
	}
	return true;
}
