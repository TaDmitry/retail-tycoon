import {
	availableBusiness,
	type Command,
	confirmedProfit,
	createGame,
	decodeGame,
	decodeGuest,
	defaultAutomationFilter,
	defaultFilter,
	developmentQuote,
	encodeGuest,
	type Entry,
	entryCore,
	execute,
	type Game,
	inspectGuest,
	type Intent,
	isCommand,
	localAutomation,
	localFinance,
	operationRows,
	outletRules,
	pack,
	reconcile,
	reservedRent,
	type RuleIntent,
	settle,
	snapshot,
	type VerifiedCommand,
} from '@retail-tycoon/game-core';
import { expect, it } from 'vitest';

import { playGuest } from './index';

const seed = '00000000-0000-4000-8000-000000000001';
const start = () => createGame(crypto.randomUUID(), seed, 2);
const bread: RuleIntent = {
	kind: 'rule',
	productId: 'bread',
	threshold: 30,
	quantity: 100,
	maxUnitCents: null,
	maxBudgetCents: null,
	enabled: true,
};

function command(game: Game, intent: Intent, outletId: number | null = 1): Command {
	return {
		...intent,
		outletId,
		gameId: game.id,
		revision: game.revision,
		commandId: crypto.randomUUID(),
	};
}

function run(initial = start()) {
	let game = initial;
	const entries: Entry[] = [];
	const history: VerifiedCommand[] = [];
	function post(action: Intent, outletId: number | null = 1, quotes?: number[]) {
		const intent = command(game, action, outletId);
		const result = execute(game, intent, false, quotes);
		if ('error' in result) throw Error(result.error);
		const row = {
			commandId: intent.commandId,
			outletId,
			day: game.day,
			kind: intent.kind,
			intent,
			result: result.effect,
			revision: result.game.revision,
		};
		entries.push(pack(intent, result.effect));
		history.push(row);
		game = result.game;
		return row;
	}
	return {
		get game() {
			return game;
		},
		entries,
		history,
		post,
		advance: (quotes?: number[]) => post({ kind: 'advance', day: game.day }, null, quotes),
	};
}

function quietDay(game: Game) {
	return settle(
		game,
		new Map(
			game.outlets.map((outlet) => [
				outlet.id,
				{
					visitors: outletRules[outlet.type].traffic,
					buyers: 0,
					demand: outlet.stock.map(() => 0),
				},
			])
		)
	);
}

it('validates fixed settings, keeps one identity even when disabled and never advances on configuration', () => {
	const initial = start();
	const state = run(initial);
	expect(initial.rules).toEqual([]);
	for (const field of ['threshold', 'quantity', 'maxUnitCents', 'maxBudgetCents']) {
		for (const bad of [0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity]) {
			expect(execute(initial, command(initial, { ...bread, [field]: bad }))).toEqual({
				error: 'ruleError',
			});
		}
	}
	for (const field of ['threshold', 'quantity'])
		expect(execute(initial, command(initial, { ...bread, [field]: 501 }))).toEqual({
			error: 'ruleError',
		});
	expect(execute(initial, command(initial, { ...bread, productId: 'eggs' }))).toEqual({
		error: 'product',
	});
	expect(execute(initial, command(initial, bread, 2))).toEqual({ error: 'product' });
	expect(isCommand(command(initial, bread, null))).toBe(false);
	expect(isCommand({ ...command(initial, bread), ruleId: 'client' })).toBe(false);
	expect(isCommand({ ...command(initial, bread), enabled: 'true' })).toBe(false);
	const active = state.post({ ...bread, threshold: 500, quantity: 500 });
	const disabled = state.post({ ...bread, enabled: false });
	expect(operationRows(active)).toEqual([]);
	expect(operationRows(disabled)).toEqual([]);
	expect(state.game.rules).toMatchObject([
		{ ruleId: '1:bread', enabled: false, threshold: 30, quantity: 100 },
	]);
	expect(state.game).toEqual({ ...initial, revision: 3, rules: state.game.rules });
	expect(state.advance().result).not.toHaveProperty('automation');
	expect(state.game.reports[0]).not.toHaveProperty('automation');
	state.post(bread);
	expect(state.game.rules).toHaveLength(1);
	expect(execute(state.game, active.intent)).toEqual({ error: 'changed' });
	expect(reconcile(state.game, state.history).audit.status).toBe('balanced');
	expect(start().rules).toEqual([]);
});

it('orders exactly Q below N; applies inclusive limits and checks capacity, cash and rent in order', () => {
	const before = run({ ...start(), businessCents: 101000 });
	before.post({ kind: 'buy', lines: [{ productId: 'bread', quantity: 10, unitCents: 100 }] });
	const exact = { ...bread, maxUnitCents: 100, maxBudgetCents: 10000 };
	before.post(exact);
	const initial = before.game;
	const paid = quietDay(initial);
	expect(initial.businessCents).toBe(100000);
	expect(reservedRent(initial)).toBe(30000);
	expect(paid.game.businessCents).toBe(90000);
	expect(availableBusiness(paid.game)).toBe(60000);
	expect(confirmedProfit(paid.game)).toBe(0n);
	expect(paid.game.outlets[0].stock[0]).toMatchObject({ quantity: 110, totalCostCents: 11000 });
	expect(paid.effect.report).toMatchObject({
		cashCents: -10000,
		grossCents: 0,
		automation: { checked: 1, purchased: 1, skipped: 0, totalCents: 10000 },
	});
	const equal = run(initial);
	equal.post({ kind: 'buy', lines: [{ productId: 'bread', quantity: 20, unitCents: 100 }] });
	expect(quietDay(equal.game).effect.automation).toMatchObject([
		{ reason: 'threshold', stockBefore: 30 },
	]);
	const full = run(initial);
	full.post({ kind: 'buy', lines: [{ productId: 'bun', quantity: 420, unitCents: 50 }] });
	const skipped = (base: Game, rule: RuleIntent, reason: string) => {
		const state = run(base);
		state.post(rule);
		const { effect, game } = quietDay(state.game);
		expect(effect.automation).toMatchObject([{ reason }]);
		expect(game.businessCents).toBe(base.businessCents);
		expect(game.outlets).toEqual(base.outlets);
		expect(effect.report.automation).toMatchObject({ purchased: 0, skipped: 1, totalCents: 0 });
	};
	skipped(full.game, { ...bread, maxUnitCents: 99, maxBudgetCents: 1 }, 'price');
	skipped(full.game, { ...bread, maxBudgetCents: 9999 }, 'budget');
	skipped(full.game, bread, 'capacity');
	skipped({ ...initial, businessCents: 9999 }, bread, 'funds');
	skipped({ ...initial, businessCents: 35000 }, bread, 'reserve');
	expect(quietDay({ ...initial, businessCents: 40000 }).game.businessCents).toBe(30000);
});

it('uses a stable product order and the remaining shared cash, and continues past a skipped rule', () => {
	const state = run({ ...start(), businessCents: 45000 });
	state.post({ ...bread, productId: 'bun', quantity: 200 });
	state.post(bread);
	state.post({ ...bread, productId: 'cheese', quantity: 1 });
	const day = quietDay({ ...state.game, rules: state.game.rules.toReversed() });
	expect(day.effect.automation?.map((item) => [item.productId, item.reason])).toEqual([
		['bread', 'purchased'],
		['bun', 'reserve'],
		['cheese', 'purchased'],
	]);
	expect(day.game.businessCents).toBe(34700);
	const tight = run();
	tight.post({ ...bread, productId: 'bun', quantity: 100 });
	tight.post({ ...bread, quantity: 401 });
	expect(quietDay(tight.game).effect.automation?.map((row) => row.reason)).toEqual([
		'purchased',
		'capacity',
	]);
});

it('sells receipts immediately and restores a V5 journal without restating prices, reports or effect IDs', () => {
	const old = run();
	const original = old.advance();
	const {
		rules,
		adaptFromRevision,
		forecastBasis,
		forecasts,
		economyVersion,
		marketingCents,
		campaign,
		freePlay,
		...legacy
	} = snapshot(old.game);
	const v5 = decodeGuest({ ...legacy, format: 5, operations: old.entries.map(entryCore) });
	if (!v5) throw Error('Invalid V5');
	expect(v5.game.rules).toEqual([]);
	const state = run(v5.game);
	state.entries.push(...v5.entries);
	state.history.push(...v5.commands);
	state.post({ ...bread, maxUnitCents: 90 });
	const day = state.advance([90]);
	const previous = structuredClone(state.game.reports);
	const report = previous[1];
	if (!report) throw Error('Missing day');
	expect(report.sold).toBeGreaterThan(0);
	expect(report.cashCents).toBe(report.revenueCents - 9000);
	expect(report.costCents).toBe(report.sold * 90);
	expect(report.grossCents).toBe(report.revenueCents - report.costCents);
	expect(day.revision).toBe(day.intent.revision + 1);
	state.post({ ...bread, threshold: 500, maxUnitCents: 99 });
	const skip = state.advance();
	expect(operationRows(skip).some((row) => row.type === 'buy')).toBe(false);
	expect(state.game.reports.slice(0, 2)).toEqual(previous);
	const guest = decodeGuest(JSON.parse(encodeGuest(state.game, state.entries)));
	if (!guest) throw Error('Invalid V6');
	expect(guest.game).toEqual(state.game);
	expect(decodeGame(guest.game)).toEqual(state.game);
	const { economyStart, adaptationStart, adaptation, ...legacyResult } =
		original.result as import('@retail-tycoon/game-core').DayEffect & {
			adaptationStart?: unknown;
			economyStart?: unknown;
		};
	expect(guest.commands[0]).toEqual({ ...original, result: legacyResult });
	const { audit, commands } = reconcile(state.game, state.history);
	expect(audit.status).toBe('balanced');
	expect(commands).toEqual(guest.commands);
	const history = localAutomation(state.game, commands, audit, defaultAutomationFilter);
	expect(history.entries).toMatchObject([
		{ day: 3, reason: 'price', unitCents: 100, operationId: null },
		{
			day: 2,
			reason: 'purchased',
			id: state.game.id + ':2:1:bread',
			maxUnitCents: 90,
			unitCents: 90,
			operationId: day.commandId + ':-40',
		},
	]);
	const finance = localFinance(state.game, commands, audit, { ...defaultFilter, type: 'buy' });
	expect(finance.operations).toMatchObject([
		{
			type: 'buy',
			source: 'automation',
			ruleId: '1:bread',
			id: history.entries[1]?.operationId,
			quantity: 100,
			unitCents: 90,
			outflow: 9000,
			inventoryCents: 9000,
		},
	]);
	expect(finance.total?.purchased).toBe('9000');
	expect(finance.total?.net).toBe(String(confirmedProfit(state.game)));
});

it('retains rules on upgrade, isolates two stores, and links all forty checks through pagination', () => {
	const state = run();
	for (const item of outletRules.kiosk.products) {
		state.post({
			kind: 'price',
			productId: item.id,
			retailCents: Math.round(item.marketCents + item.costCents / 2),
		});
		state.post({
			...bread,
			productId: item.id,
			quantity: item.baseDemand * 2,
			threshold: item.baseDemand * 2,
		});
	}
	while (developmentQuote(state.game, 'upgrade', 1).error) {
		if (state.game.day >= 30) throw Error('Expected to earn upgrade');
		state.advance();
	}
	const original = structuredClone(state.game.rules);
	state.post({ kind: 'upgrade' });
	state.post({ kind: 'open' }, 2);
	expect(state.game.rules).toEqual(original);
	expect(state.game.outlets[1]?.stock.every((row) => row.quantity === 0)).toBe(true);
	const first = quietDay(state.game);
	expect(first.effect.automation?.every((check) => check.outletId === 1)).toBe(true);
	expect(first.game.outlets[1]).toEqual(state.game.outlets[1]);
	for (const outlet of state.game.outlets.toReversed()) {
		for (const { productId } of outlet.stock.toReversed()) {
			state.post({ ...bread, productId, threshold: 1500, quantity: 1 }, outlet.id);
		}
	}
	expect(state.game.rules).toHaveLength(40);
	const before = state.game;
	const day = state.advance();
	const summary = state.game.reports.at(-1);
	expect(summary?.automation).toMatchObject({ checked: 40, purchased: 40, skipped: 0 });
	expect(summary?.cashCents).toBe(state.game.businessCents - before.businessCents);
	expect(summary?.outlets?.map((outlet) => outlet.automation?.purchased)).toEqual([20, 20]);
	expect(decodeGame(state.game)).toEqual(state.game);
	const restored = decodeGuest(JSON.parse(encodeGuest(state.game, state.entries)));
	if (!restored) throw Error('Missing chain');
	expect(restored.game).toEqual(state.game);
	const { commands, audit } = reconcile(state.game, state.history);
	expect(audit.status).toBe('balanced');
	const firstPage = localAutomation(state.game, commands, audit, defaultAutomationFilter);
	const secondPage = localAutomation(state.game, commands, audit, {
		...defaultAutomationFilter,
		page: 2,
	});
	expect(firstPage.entries).toHaveLength(25);
	const forty = firstPage.entries.concat(secondPage.entries).slice(0, 40);
	expect(new Set(forty.map((item) => item.id)).size).toBe(40);
	expect(forty.map((item) => item.ruleId)).toEqual(before.rules.map((rule) => rule.ruleId));
	expect(forty[0]?.operationId).toBe(day.commandId + ':-40');
	expect(forty.at(-1)?.operationId).toBe(day.commandId + ':-1');
	const secondStore = localAutomation(state.game, commands, audit, {
		scope: 2,
		result: 'purchased',
		page: 1,
	});
	expect(secondStore.count).toBe(20);
	expect(
		secondStore.entries.every((entry) => entry.outletId === 2 && entry.stockBefore === 0)
	).toBe(true);
	const exact = localFinance(state.game, commands, audit, {
		...defaultFilter,
		query: day.commandId + ':-4',
	});
	expect(exact.operations.map((row) => row.id)).toEqual([day.commandId + ':-4']);
});

it('blocks inconsistent rule snapshots, quotes, check outcomes and histories instead of trusting saved answers', async () => {
	const state = run();
	state.post({ ...bread, maxUnitCents: 50 });
	state.advance();
	state.post(bread);
	const { game, entries, history } = state;
	const bad = { ...game, rules: game.rules.map((rule) => ({ ...rule, threshold: 32 })) };
	expect(reconcile(bad, history).audit.status).toBe('mismatch');
	expect(decodeGame({ ...game, rules: game.rules.concat(game.rules) })).toBeNull();
	expect(decodeGame({ ...game, rules: [{}] })).toBeNull();
	expect(decodeGame({ ...game, format: 5 })).toBeNull();
	for (const patch of [
		{ threshold: 31 },
		{ stockBefore: 1 },
		{ reason: 'purchased' },
		{ unitCents: 101 },
		{ totalCents: 10001 },
	]) {
		const changed = structuredClone(history);
		const result = changed[1]?.result;
		if (result?.kind !== 'advance' || !result.automation?.[0]) throw Error('Missing check');
		Object.assign(result.automation[0], patch);
		expect(reconcile(game, changed).audit.status).toBe('mismatch');
	}
	const changed = structuredClone(entries);
	const packed = changed[1];
	const day = packed && entryCore(packed);
	if (day?.[1] !== 'automated' || !day[5][0]) throw Error('Missing guest check');
	day[4][0] = 101;
	expect(inspectGuest({ ...snapshot(game), operations: changed })?.audit.status).toBe('mismatch');
	day[4][0] = 100;
	day[5][0][7] = 'purchased';
	const raw = encodeGuest(game, changed);
	sessionStorage.setItem('retail.guest', raw);
	try {
		expect(await playGuest(command(game, { kind: 'advance', day: game.day }, null))).toEqual({
			error: 'inconsistent',
		});
		expect(sessionStorage.getItem('retail.guest')).toBe(raw);
	} finally {
		sessionStorage.removeItem('retail.guest');
	}
});

it('never posts a second receipt after a guest retry, or a partial receipt on failure', async () => {
	const initial = start();
	sessionStorage.setItem('retail.guest', encodeGuest(initial, []));
	try {
		const setup = command(initial, bread);
		const result = await playGuest(setup);
		if ('error' in result) throw Error(result.error);
		expect(await playGuest(setup)).toEqual(result);
		expect(await playGuest({ ...setup, ...bread, quantity: 99 })).toEqual({ error: 'reuse' });
		const cmd = command(result.game, { kind: 'advance', day: 1 }, null);
		const day = await playGuest(cmd);
		const raw = sessionStorage.getItem('retail.guest');
		expect(day).toMatchObject({
			game: { day: 2, revision: 3, reports: [{ automation: { purchased: 1 } }] },
		});
		expect(await playGuest(cmd)).toEqual(day);
		expect(sessionStorage.getItem('retail.guest')).toBe(raw);
		const before = structuredClone(result.game);
		expect(execute(result.game, cmd, { visitors: 1, buyers: 0, demand: [] })).toEqual({
			error: 'overflow',
		});
		expect(result.game).toEqual(before);
	} finally {
		sessionStorage.removeItem('retail.guest');
	}
});

it('keeps diagnostics bounded and the verified prefix intact after an early invalid check', () => {
	const state = run();
	state.post(bread);
	for (let day = 1; day <= 120; day++) state.advance();
	const { history, game } = state;
	const damaged = structuredClone(history);
	const day = damaged[3]?.result;
	if (day?.kind !== 'advance' || !day.automation?.[0]) throw Error('Missing check');
	Object.assign(day.automation[0], {
		threshold: 31,
		stockBefore: { unexpected: 'x'.repeat(100000) },
	});
	const original = JSON.stringify({ game, damaged });
	const { audit, commands } = reconcile(game, damaged);
	expect(audit.status).toBe('mismatch');
	expect(commands).toEqual(history.slice(0, 3));
	expect(audit.differences).toContainEqual({
		field: 'reports.length',
		expected: '2',
		actual: '120',
		delta: '118',
	});
	expect(audit.differences).toContainEqual({
		field: 'operation.4.automation.0.threshold',
		expected: '30',
		actual: '31',
		delta: '1',
	});
	expect(audit.differences.find((item) => item.field.endsWith('.stockBefore'))?.actual).toBe(
		'object(1)'
	);
	expect(JSON.stringify(audit).length).toBeLessThan(2048);
	expect(JSON.stringify({ game, damaged })).toBe(original);
});
