import { environmentEconomyVersion, maxGameDay } from './economy.ts';
import { availableBusiness } from './finance.ts';
import { isNatural, issueStock } from './inventory.ts';
import {
	activeAd,
	isMarketingOfferId,
	type MarketingOfferId,
	marketingOffers,
} from './marketing.ts';
import { withStock } from './purchase.ts';
import type { Game } from './state.ts';
import { matches, record } from './validation.ts';

export const eventKinds = ['festival', 'outage', 'delivery-delay', 'theft'] as const;
export type EventKind = (typeof eventKinds)[number];
export const eventOrdinalBase = -121;
export const normalTrafficBps = 10_000;
const cashLimit = 2_000;
const stockLimit = 3;
export interface GameEvent {
	outletId: number;
	kind: EventKind;
	cashLossCents: number;
	stockLoss: { productId: string; quantity: number; costCents: number } | null;
	delayedContracts: string[];
}
export interface OutletEnvironment {
	outletId: number;
	trafficBps: number;
	offerId: MarketingOfferId | null;
	event: EventKind | null;
	cashLossCents: number;
	stockLossCents: number;
}

export function stream(key: string) {
	// FNV-1a + Mulberry32, historical demand stream unchanged.
	let state = 2166136261;
	for (const char of key) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let x = Math.imul(state ^ (state >>> 15), state | 1);
		x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
		return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
	};
}
export function eventKindAt(seed: string, day: number, outletId: number): EventKind | null {
	// Let the new player establish one week of trade before unexpected changes.
	if (day < 8) return null;
	const roll = Math.floor(stream([seed, day, outletId, 'event', 'v1'].join('/'))() * 10_000);
	if (roll < 400) return 'festival';
	if (roll < 500) return 'outage';
	if (roll < 700) return 'delivery-delay';
	if (roll < 900) return 'theft';
	return null;
}

export function applyEvents(initial: Game) {
	let game = initial;
	const events: GameEvent[] = [];
	if (initial.economyVersion !== environmentEconomyVersion) return { game, events };
	for (const outlet of initial.outlets.toSorted((a, b) => a.id - b.id)) {
		const kind = eventKindAt(game.seed, game.day, outlet.id);
		if (!kind) continue;
		const event: GameEvent = {
			outletId: outlet.id,
			kind,
			cashLossCents: 0,
			stockLoss: null,
			delayedContracts: [],
		};
		if (kind === 'delivery-delay') {
			if (game.day + 1 >= maxGameDay) continue;
			event.delayedContracts = (game.contracts ?? [])
				.filter(
					(contract) =>
						contract.outletId === outlet.id &&
						contract.nextDay === game.day &&
						contract.delayedFromDay === undefined
				)
				.map((contract) => contract.contractId);
			if (!event.delayedContracts.length) continue;
		} else if (kind === 'theft') {
			// Losses are operating expenses, not sales; rent reserve is not stolen.
			const cashLossCents = Math.min(cashLimit, availableBusiness(game));
			const stocked = outlet.stock.filter((row) => row.quantity > 0);
			const roll = stream([game.seed, game.day, outlet.id, 'event-stock', 'v1'].join('/'))();
			const row = stocked[Math.floor(roll * stocked.length)];
			if (row) {
				const quantity = Math.min(stockLimit, row.quantity);
				const { issuedCents, remaining } = issueStock(row, quantity);
				event.stockLoss = { productId: row.productId, quantity, costCents: issuedCents };
				game = {
					...game,
					outlets: withStock(
						game,
						outlet,
						outlet.stock.map((item) => (item === row ? { ...item, ...remaining } : item))
					),
				};
			}
			event.cashLossCents = cashLossCents;
			game = { ...game, businessCents: game.businessCents - cashLossCents };
		}
		events.push(event);
	}
	return { game, events };
}

function trafficFor(offerId: MarketingOfferId | null, event: EventKind | null) {
	if (event === 'outage') return 0;
	const bonus = offerId === null ? 0 : marketingOffers[offerId].boostBps;
	return normalTrafficBps + bonus + (event === 'festival' ? 2000 : 0);
}

export function environmentFor(
	game: Game,
	outletId: number,
	events: GameEvent[]
): OutletEnvironment | undefined {
	const ad = activeAd(game, outletId);
	const happened = events.find((event) => event.outletId === outletId);
	if (!ad && !happened) return undefined;
	const offerId = ad?.offerId ?? null;
	const event = happened?.kind ?? null;
	return {
		outletId,
		offerId,
		event,
		trafficBps: trafficFor(offerId, event),
		cashLossCents: happened?.cashLossCents ?? 0,
		stockLossCents: happened?.stockLoss?.costCents ?? 0,
	};
}

export function scaleVisitors(raw: number, trafficBps: number) {
	return Math.floor((raw * trafficBps + 5000) / 10_000);
}

function isEventKind(input: unknown): input is EventKind {
	return eventKinds.some((kind) => kind === input);
}

export function validEnvironment(value: unknown, outletId: number): value is [OutletEnvironment] {
	if (!Array.isArray(value) || value.length !== 1) return false;
	const env: unknown = value[0];
	if (
		!record(env) ||
		env.outletId !== outletId ||
		(env.offerId !== null && !isMarketingOfferId(env.offerId)) ||
		(env.event !== null && !isEventKind(env.event)) ||
		(env.event === null && env.offerId === null) ||
		!isNatural(env.cashLossCents) ||
		env.cashLossCents > cashLimit ||
		!isNatural(env.stockLossCents) ||
		env.stockLossCents > Number.MAX_SAFE_INTEGER - env.cashLossCents
	)
		return false;
	if (env.event !== 'theft' && (env.cashLossCents !== 0 || env.stockLossCents !== 0)) return false;
	return matches(env, {
		outletId,
		offerId: env.offerId,
		event: env.event,
		trafficBps: trafficFor(env.offerId, env.event),
		cashLossCents: env.cashLossCents,
		stockLossCents: env.stockLossCents,
	});
}
