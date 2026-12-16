import {
	availableBusiness,
	type Command,
	createGame,
	decodeGame,
	decodeGuest,
	developmentQuote,
	encodeGuest,
	type Entry,
	execute,
	FORMAT,
	gameEconomy,
	type Intent,
	legacyEconomyVersion,
	operationRows,
	pack,
	reconcile,
	reservedRent,
	snapshot,
	type VerifiedCommand,
} from '@retail-tycoon/game-core';
import { expect, it } from 'vitest';

const seed = '00000000-0000-4000-8000-000000000001';
const id = '20000000-0000-4000-8000-000000000001';
function run(initial = createGame(id, seed, 2)) {
	let game = initial;
	const history: VerifiedCommand[] = [];
	const entries: Entry[] = [];
	function submit(action: Intent, outletId: number | null = null) {
		const intent: Command = {
			...action,
			outletId,
			gameId: game.id,
			revision: game.revision,
			commandId: '10000000-0000-4000-8000-' + String(game.revision).padStart(12, '0'),
		};
		const result = execute(game, intent);
		if ('error' in result) throw Error(result.error);
		const row = {
			day: game.day,
			commandId: intent.commandId,
			kind: action.kind,
			revision: result.game.revision,
			intent,
			result: result.effect,
			outletId,
		};
		history.push(row);
		entries.push(pack(intent, result.effect));
		game = result.game;
		return row;
	}
	return {
		get game() {
			return game;
		},
		history,
		entries,
		submit,
		advance: () => submit({ kind: 'advance', day: game.day }),
	};
}

it('pins V1–V7 economics on import and preserves the historical profile 2 marker before its first recorded day', () => {
	const native = run();
	expect(native.game.format).toBe(FORMAT);
	expect(gameEconomy(native.game).emaZeroCutoff).toBe(2);
	const command = native.submit({ kind: 'price', productId: 'bread', retailCents: 99 }, 1);
	expect(command.result).toHaveProperty('economyStart', 2);
	expect(reconcile({ ...native.game, economyVersion: 1 }, native.history).audit.status).toBe(
		'mismatch'
	);
	const legacy = run(createGame(id, seed, legacyEconomyVersion));
	for (let day = 1; day <= 31; day++) legacy.advance();
	const { economyVersion, freePlay, campaign, marketingCents, ...v7 } = snapshot(legacy.game);
	const restored = decodeGuest({ ...v7, format: 7, operations: legacy.entries });
	expect(restored?.game).toEqual(legacy.game);
	expect(restored?.commands).toEqual(legacy.history);
	expect(restored?.game.reports[29]).toMatchObject({
		cashCents: -30000,
		rent: { amountCents: 30000, status: 'paid' },
	});
});

it('routes tiny EMA residual to zero only in newly pinned profile 2 runs', () => {
	for (const economyVersion of [1, 2] as const) {
		const state = run(createGame(id, seed, economyVersion));
		state.submit({ kind: 'price', productId: 'bread', retailCents: 250 }, 1);
		for (let day = 1; day <= 62; day++) state.advance();
		const bread = state.game.forecasts[0]?.products.find((item) => item.productId === 'bread');
		expect(bread?.forecastScaled).toBe(economyVersion === 1 ? 2 : 0);
		expect(reconcile(state.game, state.history).audit.status).toBe('balanced');
	}
});

it('seals loss/final position on day 365 and continues via one non-monetary command', () => {
	const state = run();
	for (let day = 1; day <= 365; day++) state.advance();
	const { game, history } = state;
	expect(game).toMatchObject({
		status: 'complete',
		day: 365,
		freePlay: false,
		campaign: {
			result: 'lost',
			day: 365,
			stage: 'kiosk',
			businessCents: 640000,
			inventoryCents: 0,
			capitalCents: 640000,
			profitCents: '-360000',
			personalCents: 0,
			commandCount: 365,
		},
	});
	const terminal = game.campaign;
	expect(reservedRent(game)).toBe(0);
	const open = state.submit({ kind: 'continue-free-play' });
	expect(operationRows(open)).toEqual([]);
	expect(state.game).toMatchObject({
		status: 'active',
		day: 366,
		freePlay: true,
		campaign: terminal,
	});
	expect(reservedRent(state.game)).toBe(30000);
	for (let day = 366; day <= 390; day++) state.advance();
	expect(state.game.reports.at(-1)).toMatchObject({
		day: 390,
		rent: { amountCents: 30000, status: 'paid' },
	});
	expect(state.game.businessCents).toBe(610000);
	expect(state.game.campaign).toEqual(terminal);
	expect(decodeGame(state.game)).toEqual(state.game);
	expect(reconcile(state.game, history).audit.status).toBe('balanced');
	expect(decodeGuest(JSON.parse(encodeGuest(state.game, state.entries)))?.game).toEqual(state.game);
	if (!terminal) throw Error('Missing terminal outcome');
	expect(
		reconcile(
			{ ...state.game, campaign: { ...terminal, capitalCents: terminal.capitalCents - 1 } },
			history
		).audit.status
	).toBe('mismatch');
});

it('imports a completed V7 compact run and leaves its reports and finance IDs unchanged', () => {
	const legacy = run(createGame(id, seed, legacyEconomyVersion));
	while (legacy.game.status === 'active') legacy.advance();
	const { economyVersion, campaign, freePlay, marketingCents, ...v7 } = snapshot(legacy.game);
	const restored = decodeGuest({ ...v7, format: 7, operations: legacy.entries });
	if (!restored) throw Error('Expected migrated V7');
	expect(restored.game.campaign).toEqual(campaign);
	expect(restored.game.reports).toEqual(legacy.game.reports);
	expect(restored.commands.flatMap(operationRows)).toEqual(legacy.history.flatMap(operationRows));
	const state = run(restored.game);
	state.history.push(...restored.commands);
	state.entries.push(...restored.entries);
	state.submit({ kind: 'continue-free-play' });
	state.advance();
	expect(state.game.campaign).toEqual(campaign);
	expect(decodeGuest(JSON.parse(encodeGuest(state.game, state.entries)))?.game).toEqual(state.game);
});

it('gives the same pinned economy a valid winning strategy and a deliberate bankruptcy strategy', () => {
	const earned = run();
	const failed = run();
	function supply(state: ReturnType<typeof run>, margin: boolean) {
		const { game } = state;
		const rules = gameEconomy(game);
		for (const outlet of game.outlets) {
			let cash = availableBusiness(state.game);
			let capacity = outlet.capacity - outlet.stock.reduce((sum, row) => sum + row.quantity, 0);
			const lines = rules.outlets[outlet.type].products.flatMap((product) => {
				const row = outlet.stock.find((item) => item.productId === product.id);
				if (!row) throw Error('Missing product');
				const retailCents = margin ? Math.round(product.marketCents + product.costCents / 2) : 1;
				if (row.retailCents !== retailCents)
					state.submit({ kind: 'price', productId: product.id, retailCents }, outlet.id);
				const target = product.baseDemand * (margin && outlet.type === 'kiosk' ? 2 : 3);
				const quantity = Math.min(
					target - row.quantity,
					Math.floor(cash / product.costCents),
					capacity
				);
				if (quantity <= 0) return [];
				cash -= quantity * product.costCents;
				capacity -= quantity;
				return [{ productId: product.id, quantity, unitCents: product.costCents }];
			});
			if (lines.length) state.submit({ kind: 'buy', lines }, outlet.id);
		}
	}
	while (earned.game.status === 'active') {
		if (!developmentQuote(earned.game, 'upgrade', 1).error) earned.submit({ kind: 'upgrade' }, 1);
		if (!developmentQuote(earned.game, 'open', 2).error) earned.submit({ kind: 'open' }, 2);
		supply(earned, true);
		earned.advance();
	}
	while (failed.game.status === 'active') {
		supply(failed, false);
		failed.advance();
	}
	expect(earned.game.campaign).toMatchObject({
		result: 'won',
		stage: 'chain',
		day: 365,
		capitalCents: 15003810,
	});
	expect(failed.game.campaign).toMatchObject({ result: 'bankrupt', day: 90 });
	expect(reconcile(earned.game, earned.history).audit.status).toBe('balanced');
	expect(reconcile(failed.game, failed.history).audit.status).toBe('balanced');
	expect(
		execute(failed.game, {
			kind: 'continue-free-play',
			gameId: id,
			commandId: '30000000-0000-4000-8000-000000000001',
			revision: failed.game.revision,
			outletId: null,
		})
	).toEqual({ error: 'bankrupt' });
});
