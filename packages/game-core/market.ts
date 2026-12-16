import type { Product } from './catalog.ts';
import { marketEconomyVersion, maxGameDay } from './economy.ts';
import type { OutletType } from './inventory.ts';
import type { Game } from './state.ts';

const bandDays = 30;
const basis = 10_000;
const bands = [
	{ kind: 'value', multiplierBps: 6_500 },
	{ kind: 'standard', multiplierBps: 11_000 },
] as const;

type MarketContext = Pick<Game, 'economyVersion' | 'day'>;

export function marketBand(game: MarketContext, outletType: OutletType) {
	if (game.economyVersion !== marketEconomyVersion || outletType !== 'store') return null;
	const phase = Math.floor((game.day - 1) / bandDays);
	const band = phase % 2 === 0 ? bands[0] : bands[1];
	const next = (phase + 1) * bandDays + 1;
	return { ...band, nextDay: next < maxGameDay ? next : null };
}

export function marketReferenceCents(
	game: MarketContext,
	outletType: OutletType,
	product: Pick<Product, 'marketCents'>
) {
	const band = marketBand(game, outletType);
	return band
		? Math.floor((product.marketCents * band.multiplierBps + basis / 2) / basis)
		: product.marketCents;
}
