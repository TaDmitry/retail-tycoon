import { campaignRentDay, confirmedProfit, RENT_PERIOD, reservedRent, safe } from './finance.ts';
import { createOutlet, outletRules } from './inventory.ts';
import type { Game, TradingOutlet } from './state.ts';

export const progression = {
	upgrade: { costCents: 300_000, profitCents: 100_000 },
	open: { costCents: 500_000, profitCents: 0 },
} as const;
export type Development = keyof typeof progression;

function developedOutlets(game: Game, kind: Development): Game['outlets'] {
	const first = game.outlets[0];
	const amountCents = outletRules.store.rent;
	if (kind === 'upgrade') {
		const store = createOutlet(first.id, 'store');
		const stock = store.stock.map(
			(row) => first.stock.find((old) => old.productId === row.productId) ?? row
		);
		return [{ ...first, ...store, stock, rent: { ...first.rent, amountCents } }];
	}
	const due = game.day + RENT_PERIOD - 1;
	const second: TradingOutlet = {
		...createOutlet(2, 'store'),
		openedDay: game.day,
		rent: { amountCents, firstDay: due, nextDay: due, period: RENT_PERIOD },
	};
	return [first, second];
}

export function developmentQuote(game: Game, kind: Development, outletId: number | null) {
	const { costCents, profitCents } = progression[kind];
	const eligible =
		kind === 'upgrade'
			? game.stage === 'kiosk' && outletId === game.outlets[0].id
			: game.stage === 'store' && outletId === 2;
	const nextOutlets = eligible ? developedOutlets(game, kind) : null;
	const reservedCents = nextOutlets
		? reservedRent({ ...game, outlets: nextOutlets })
		: reservedRent(game);
	const nextRent = nextOutlets?.at(-1)?.rent;
	const nextRentDay = nextRent ? campaignRentDay(game, nextRent) : null;
	const error =
		game.status === 'bankrupt'
			? 'bankrupt'
			: game.status === 'complete'
				? 'finished'
				: !eligible
					? 'development'
					: kind === 'upgrade' && confirmedProfit(game) < BigInt(profitCents)
						? 'developmentProfit'
						: costCents > game.businessCents
							? 'funds'
							: game.businessCents - costCents < reservedCents
								? 'reserve'
								: null;
	return { costCents, profitCents, reservedCents, nextRentDay, error } as const;
}

export function develop(game: Game, kind: Development, outletId: number | null) {
	const { costCents, error } = developmentQuote(game, kind, outletId);
	if (error) return { error };
	const result: Game = {
		...game,
		outlets: developedOutlets(game, kind),
		stage: kind === 'upgrade' ? 'store' : 'chain',
		businessCents: game.businessCents - costCents,
		expansionCents: safe(BigInt(game.expansionCents) + BigInt(costCents)),
	};
	return { game: result, effect: { kind, amountCents: costCents } };
}
