import {
	advanceReceipt,
	availableBusiness,
	type Command,
	createGame,
	decodeGuest,
	defaultFilter,
	defaultSupplyFilter,
	developmentQuote,
	encodeGuest,
	type Entry,
	execute,
	type Game,
	gameEconomy,
	type Intent,
	localFinance,
	localSupplies,
	maxGameDay,
	type Observation,
	operationRows,
	pack,
	quoteSupply,
	reconcile,
	settle,
	type VerifiedCommand,
} from '@retail-tycoon/game-core';
import { expect, it } from 'vitest';

const seed = '00000000-0000-4000-8000-000000000001';
const id = '20000000-0000-4000-8000-000000000012';
const fresh = () => createGame(id, seed, 2);
const sign: Intent = { kind: 'supply-contract', productId: 'bread', quantity: 75 };
const uuid = (revision: number) => '10000000-0000-4000-8000-' + String(revision).padStart(12, '0');
function command(game: Game, action: Intent, outletId: number | null = 1): Command {
	return {
		...action,
		outletId,
		gameId: id,
		commandId: uuid(game.revision),
		revision: game.revision,
	};
}
function demand(game: Game, bread = 0): Observation {
	return {
		visitors: 80,
		buyers: bread,
		demand: game.outlets[0].stock.map((row) => (row.productId === 'bread' ? bread : 0)),
	};
}
function run(initial = fresh()) {
	let game = initial;
	const history: VerifiedCommand[] = [];
	const entries: Entry[] = [];
	const post = (action: Intent, outletId: number | null = 1, observation?: Observation) => {
		const intent = command(game, action, outletId);
		const result = execute(game, intent, observation ?? false);
		if ('error' in result) throw Error(result.error);
		const row = {
			day: game.day,
			commandId: intent.commandId,
			revision: result.game.revision,
			outletId,
			intent,
			result: result.effect,
			kind: intent.kind,
		};
		history.push(row);
		entries.push(pack(intent, result.effect));
		game = result.game;
		return row;
	};
	return {
		get game() {
			return game;
		},
		post,
		history,
		entries,
		advance: (bread = 0) => post({ kind: 'advance', day: game.day }, null, demand(game, bread)),
	};
}

it('quotes pinned supplier offers including quantity boundaries and half-up rounding', () => {
	const game = fresh();
	const cases = [
		[24, 'bread', 'bakery', 100, 0, 3],
		[25, 'bread', 'bakery', 95, 5, 3],
		[74, 'bread', 'bakery', 95, 5, 3],
		[75, 'bread', 'bakery', 90, 10, 3],
		[25, 'bun', 'bakery', 48, 5, 3],
		[25, 'milk', 'fresh', 114, 5, 5],
		[1, 'water', 'pantry', 40, 0, 7],
		[1, 'soap', 'home', 70, 0, 14],
	] as const;
	for (const [quantity, productId, supplierId, unitCents, discountPercent, intervalDays] of cases)
		expect(quoteSupply(game, 1, productId, quantity)).toMatchObject({
			quote: {
				supplierId,
				unitCents,
				discountPercent,
				intervalDays,
				quantity,
				totalCents: unitCents * quantity,
				termsVersion: 1,
			},
		});
	for (const quantity of [0, 1.5, 501, Infinity])
		expect(quoteSupply(game, 1, 'bread', quantity)).toEqual({ error: 'quantityError' });
	expect(quoteSupply(game, 2, 'bread', 20)).toEqual({ error: 'product' });
	expect(quoteSupply(game, 1, 'eggs', 20)).toEqual({ error: 'product' });
});

it('charges only on the due day and sells stock that adaptive ordering already saw', () => {
	for (const version of [1, 2] as const) {
		const state = run(createGame(id, seed, version));
		const first = state.post(sign);
		expect(state.game.businessCents).toBe(1000000);
		expect(operationRows(first)).toEqual([]);
		expect(state.game.contracts).toMatchObject([
			{ contractId: first.commandId, quantity: 75, nextDay: 4, termsVersion: 1, totalCents: 6750 },
		]);
		expect(execute(state.game, command(state.game, sign))).toEqual({ error: 'supplyExists' });
		const withoutContract = settle(createGame(id, seed, version), demand(state.game)).effect;
		expect(state.advance().result).toEqual(withoutContract);
		for (let day = 2; day <= 3; day++)
			expect(state.advance().result).not.toHaveProperty('deliveries');
		state.post({
			kind: 'rule',
			productId: 'bread',
			enabled: true,
			threshold: 100,
			quantity: 25,
			maxUnitCents: null,
			maxBudgetCents: null,
			mode: 'adaptive',
			coverageDays: 3,
		});
		const due = state.advance(10);
		expect(due.result).toMatchObject({
			kind: 'advance',
			deliveries: [{ contractId: first.commandId, dueDay: 4, nextDay: 7, reason: 'purchased' }],
			automation: [{ reason: 'target', stockBefore: 75 }],
			report: {
				supplierSpendCents: 6750,
				cashCents: -5500,
				grossCents: 350,
				costCents: 900,
				sold: 10,
			},
		});
		expect(state.game.businessCents).toBe(994500);
		expect(state.game.outlets[0].stock[0]).toMatchObject({ quantity: 65, totalCostCents: 5850 });
		expect(operationRows(due).map((row) => row.type)).toEqual(['buy', 'sale', 'advance']);
		expect(operationRows(due)[0]).toMatchObject({
			id: due.commandId + ':-80',
			source: 'contract',
			contractId: first.commandId,
			supplierId: 'bakery',
			type: 'buy',
			quantity: 75,
			unitCents: 90,
			outflow: 6750,
			inventoryCents: 6750,
			operating: 0,
		});
		if (due.intent.kind !== 'advance' || due.result.kind !== 'advance')
			throw Error('Missing receipt');
		expect(advanceReceipt(state.game, due.intent, due.result)).toMatchObject({
			cashCents: -5500,
			profitCents: 350,
			operations: 3,
		});
		const { commands, audit } = reconcile(state.game, state.history);
		expect(audit.status).toBe('balanced');
		expect(localSupplies(state.game, commands, audit, defaultSupplyFilter).entries).toMatchObject([
			{ operationId: due.commandId + ':-80' },
		]);
		expect(
			localFinance(state.game, commands, audit, { ...defaultFilter, query: due.commandId + ':-80' })
				.operations
		).toEqual(operationRows(due).slice(0, 1));
		expect(decodeGuest(JSON.parse(encodeGuest(state.game, state.entries)))?.game).toEqual(
			state.game
		);
	}
});

it('records capacity, funds and reserve as distinct skips without deducting cash', () => {
	const full = run();
	full.post({ kind: 'buy', lines: [{ productId: 'bun', quantity: 450, unitCents: 50 }] });
	const sparse = {
		capacity: full.game,
		funds: { ...fresh(), businessCents: 6000 },
		reserve: { ...fresh(), businessCents: 32000 },
	};
	for (const reason of ['capacity', 'funds', 'reserve'] as const) {
		const state = run(sparse[reason]);
		state.post(sign);
		for (let day = 1; day <= 3; day++) state.advance();
		const before = state.game;
		const due = state.advance();
		expect(due.result).toMatchObject({
			deliveries: [{ reason, dueDay: 4, nextDay: 7, totalCents: 6750 }],
		});
		expect(due.result).not.toHaveProperty('report.supplierSpendCents');
		expect(operationRows(due).some((row) => row.type === 'buy')).toBe(false);
		expect(state.game.businessCents).toBe(before.businessCents);
		expect(state.game.outlets).toEqual(before.outlets);
		expect(state.game.contracts?.[0]?.nextDay).toBe(7);
	}
});

it('cancels only future receipts, and keeps each renewal keyed to its original configure command', () => {
	const state = run();
	const original = state.post(sign);
	for (let day = 1; day <= 4; day++) state.advance();
	const cancel = state.post({ kind: 'cancel-supply', productId: 'bread' });
	expect(cancel.result).toMatchObject({ kind: 'cancel-supply', contractId: original.commandId });
	expect(operationRows(cancel)).toEqual([]);
	expect(state.game).not.toHaveProperty('contracts');
	expect(
		execute(state.game, command(state.game, { kind: 'cancel-supply', productId: 'bread' }))
	).toEqual({ error: 'supplyMissing' });
	const renewed = state.post(sign);
	expect(state.game.contracts?.[0]).toMatchObject({ contractId: renewed.commandId, nextDay: 8 });
	for (let day = 5; day <= 7; day++)
		expect(state.advance().result).not.toHaveProperty('deliveries');
	state.advance();
	const { commands, audit } = reconcile(state.game, state.history);
	expect(audit.status).toBe('balanced');
	const rows = localSupplies(state.game, commands, audit, {
		scope: 1,
		result: 'purchased',
		page: 1,
	});
	expect(rows.entries.map((row) => row.contractId)).toEqual([
		renewed.commandId,
		original.commandId,
	]);
	expect(
		localSupplies(state.game, commands, audit, { scope: 2, result: 'all', page: 1 }).count
	).toBe(0);
	expect(
		localSupplies(state.game, commands, audit, { scope: 'all', result: 'skipped', page: 1 }).count
	).toBe(0);
	expect(decodeGuest(JSON.parse(encodeGuest(state.game, state.entries)))?.game).toEqual(state.game);
});

it('rebuilds supply receipts from the contract and refuses changed dates or amounts', () => {
	const state = run();
	state.post(sign);
	for (let day = 1; day <= 4; day++) state.advance();
	const altered = structuredClone(state.history);
	const effect = altered.at(-1)?.result;
	if (effect?.kind !== 'advance' || !effect.deliveries?.[0]) throw Error('Missing due effect');
	effect.deliveries[0].nextDay++;
	expect(reconcile(state.game, altered).audit.status).toBe('mismatch');
	const damaged = structuredClone(state.entries);
	const entry = damaged.at(-1);
	if (entry?.[1] !== 'forecast' || !entry[3].supplies?.[0]) throw Error('Missing compact receipt');
	entry[3].supplies[0][3]++;
	expect(decodeGuest(JSON.parse(encodeGuest(state.game, damaged)))).toBeNull();
});

it('allows a last processable delivery but rejects an initial date outside the horizon', () => {
	const game = { ...fresh(), freePlay: true, day: maxGameDay - 4 };
	const planned = execute(game, command(game, sign));
	if ('error' in planned) throw Error(planned.error);
	expect(planned.game.contracts).toMatchObject([{ nextDay: maxGameDay - 1 }]);
	const last = { ...planned.game, day: maxGameDay - 1 };
	const closed = settle(last, demand(last));
	expect(closed.effect.deliveries).toMatchObject([
		{ dueDay: maxGameDay - 1, nextDay: maxGameDay + 2, reason: 'purchased' },
	]);
	const tooLate = { ...game, day: maxGameDay - 3 };
	expect(execute(tooLate, command(tooLate, sign))).toEqual({ error: 'supplyHorizon' });
	expect(
		execute(closed.game, command(closed.game, { kind: 'advance', day: maxGameDay }, null))
	).toEqual({ error: 'overflow' });
});

it('projects two scheduled shops and automation in one day without multiplying any charge', () => {
	const state = run();
	const advance = () => state.post({ kind: 'advance', day: state.game.day }, null);
	while (state.game.stage !== 'chain') {
		if (state.game.day >= 30) throw Error('Expected to earn both stores');
		if (!developmentQuote(state.game, 'upgrade', 1).error) state.post({ kind: 'upgrade' }, 1);
		if (!developmentQuote(state.game, 'open', 2).error) {
			state.post({ kind: 'open' }, 2);
			break;
		}
		const kiosk = state.game.outlets[0];
		const products = gameEconomy(state.game).outlets[kiosk.type].products;
		let budget = availableBusiness(state.game);
		const orders = products.flatMap((product) => {
			const row = kiosk.stock.find((item) => item.productId === product.id);
			if (!row) throw Error('Missing inventory');
			const retailCents = Math.round(product.marketCents + product.costCents / 2);
			if (row.retailCents !== retailCents)
				state.post({ kind: 'price', productId: product.id, retailCents });
			const quantity = Math.min(
				product.baseDemand * 2 - row.quantity,
				Math.floor(budget / product.costCents)
			);
			if (quantity <= 0) return [];
			budget -= quantity * product.costCents;
			return [{ productId: product.id, quantity, unitCents: product.costCents }];
		});
		if (orders.length) state.post({ kind: 'buy', lines: orders });
		advance();
	}
	const second = state.post(sign, 2); // Reverse command creation order does not reorder delivery priority.
	const first = state.post(sign, 1);
	for (let i = 0; i < 3; i++) advance();
	state.post(
		{
			kind: 'rule',
			productId: 'water',
			enabled: true,
			threshold: 1000,
			quantity: 3,
			maxUnitCents: null,
			maxBudgetCents: null,
		},
		2
	);
	const cash = state.game.businessCents;
	const due = advance();
	expect(due.result).toMatchObject({
		report: {
			supplierSpendCents: 13500,
			cashCents: state.game.businessCents - cash,
			outlets: [{ supplierSpendCents: 6750 }, { supplierSpendCents: 6750 }],
		},
	});
	const charges = operationRows(due).filter((row) => row.type === 'buy');
	expect(charges).toMatchObject([
		{ order: -80, outletId: 1, source: 'contract', contractId: first.commandId, outflow: 6750 },
		{ order: -79, outletId: 2, source: 'contract', contractId: second.commandId, outflow: 6750 },
		{ order: -40, outletId: 2, source: 'automation', outflow: 120 },
	]);
	expect(reconcile(state.game, state.history).audit.status).toBe('balanced');
});
