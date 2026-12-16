import {
	availableBusiness,
	capital,
	type Command,
	confirmedProfit,
	createGame,
	decodeGuest,
	defaultFilter,
	developmentQuote,
	encodeGuest,
	type Entry,
	entryCore,
	execute,
	type Game,
	inspectGuest,
	type Intent,
	localFinance,
	outletRules,
	pack,
	reservedRent,
	snapshot,
	withdrawalLimit,
} from '@retail-tycoon/game-core';
import { expect, it } from 'vitest';

const seed = '00000000-0000-4000-8000-000000000001';
const start = () => createGame(crypto.randomUUID(), seed, 2);
const bread = (quantity: number) => ({ productId: 'bread', quantity, unitCents: 100 });

function command(game: Game, intent: Intent, outletId: number | null): Command {
	return {
		...intent,
		outletId,
		gameId: game.id,
		revision: game.revision,
		commandId: crypto.randomUUID(),
	};
}

function apply(game: Game, intent: Intent, outletId: number | null, entries?: Entry[]) {
	const cmd = command(game, intent, outletId);
	const outcome = execute(game, cmd);
	if ('error' in outcome) throw Error(outcome.error);
	entries?.push(pack(cmd, outcome.effect));
	return outcome;
}

it('rejects unavailable products, invalid stages, inadequate profit, cash and future reserve', () => {
	const game = start();
	expect(developmentQuote(game, 'upgrade', 1).error).toBe('developmentProfit');
	expect(developmentQuote(game, 'open', 2).error).toBe('development');
	expect(execute(game, command(game, { kind: 'upgrade' }, 2))).toEqual({ error: 'development' });
	expect(
		execute(
			game,
			command(game, { kind: 'buy', lines: [{ productId: 'eggs', quantity: 1, unitCents: 200 }] }, 1)
		)
	).toEqual({ error: 'product' });
	expect(
		execute(game, command(game, { kind: 'price', productId: 'eggs', retailCents: 270 }, 1))
	).toEqual({ error: 'product' });
	const { game: sold } = apply(game, { kind: 'advance', day: game.day }, null);
	const report = sold.reports[0];
	if (!report) throw Error('Missing report');
	const profitable = { ...sold, reports: [{ ...report, grossCents: 150_000 }] };
	expect(developmentQuote({ ...profitable, businessCents: 299_999 }, 'upgrade', 1).error).toBe(
		'funds'
	);
	expect(developmentQuote({ ...profitable, businessCents: 389_999 }, 'upgrade', 1).error).toBe(
		'reserve'
	);
	const stocked = apply(profitable, { kind: 'buy', lines: [bread(500)] }, 1).game;
	const upgraded = apply({ ...stocked, businessCents: 1_000_000 }, { kind: 'upgrade' }, 1).game;
	expect(upgraded.businessCents).toBe(700_000);
	expect(confirmedProfit(upgraded)).toBe(-150_000n);
	expect(upgraded.personalCents).toBe(stocked.personalCents);
	expect(capital(upgraded.businessCents, upgraded.outlets[0].stock)).toBe(750_000);
	expect(availableBusiness(upgraded)).toBe(610_000);
	expect(withdrawalLimit(upgraded)).toBe(0);

	expect(developmentQuote({ ...upgraded, businessCents: 679_999 }, 'open', 2).error).toBe(
		'reserve'
	);
	const openingOn = (day: number) =>
		developmentQuote(
			{
				...upgraded,
				day,
				outlets: [{ ...upgraded.outlets[0], rent: { ...upgraded.outlets[0].rent, nextDay: 360 } }],
			},
			'open',
			2
		);
	expect(openingOn(336)).toMatchObject({ nextRentDay: 365, reservedCents: 180_000 });
	expect(openingOn(337)).toMatchObject({ nextRentDay: null, reservedCents: 90_000 });
	const opened = apply({ ...upgraded, businessCents: 800_000 }, { kind: 'open' }, 2).game;
	expect(opened.businessCents).toBe(300_000);
	expect(reservedRent(opened)).toBe(180_000);
	expect(availableBusiness(opened)).toBe(120_000);
	expect(opened.outlets[0]).toEqual(upgraded.outlets[0]);
	expect(opened.outlets[1]?.stock.every((row) => !row.quantity && !row.totalCostCents)).toBe(true);
	expect(developmentQuote(opened, 'open', 2).error).toBe('development');

	const bought = apply(opened, { kind: 'buy', lines: [bread(50)] }, 2).game;
	const priced = apply(bought, { kind: 'price', productId: 'bread', retailCents: 140 }, 2).game;
	expect(priced.outlets[0].stock[0]).toMatchObject({
		quantity: 500,
		totalCostCents: 50000,
		retailCents: 125,
	});
	expect(priced.outlets[1]?.stock[0]).toMatchObject({
		quantity: 50,
		totalCostCents: 5000,
		retailCents: 140,
	});
	expect(execute(priced, command(priced, { kind: 'advance', day: priced.day }, 2))).toEqual({
		error: 'product',
	});

	const [first, second] = priced.outlets;
	if (!second) throw Error('Missing store');
	const scheduled = {
		...priced,
		day: 30,
		businessCents: 95_000,
		reports: Array.from({ length: 29 }, (_, index) => ({ ...report, day: index + 1 })),
		outlets: [
			{ ...first, rent: { ...first.rent, nextDay: 30 } },
			{ ...second, rent: { ...second.rent, nextDay: 30 } },
		],
	} satisfies Game;
	const day = apply(scheduled, { kind: 'advance', day: 30 }, null);
	expect(day.game).toMatchObject({ status: 'bankrupt', day: 30, revision: scheduled.revision + 1 });
	const last = day.game.reports.at(-1);
	expect(last?.outlets?.map((item) => [item.outletId, item.rent?.status])).toEqual([
		[1, 'paid'],
		[2, 'unpaid'],
	]);
	expect(last?.operatingCents).toBe(90_000);
	expect(day.game.businessCents).toBe(scheduled.businessCents + (last?.cashCents ?? 0));
	const paid = apply(
		{ ...scheduled, businessCents: 180_000 },
		{ kind: 'advance', day: 30 },
		null
	).game;
	expect(paid.outlets.map((item) => item.rent.nextDay)).toEqual([60, 60]);
	expect(paid.reports.at(-1)?.operatingCents).toBe(180_000);
	expect(
		apply(
			{ ...scheduled, outlets: [scheduled.outlets[1], scheduled.outlets[0]] },
			{ kind: 'advance', day: 30 },
			null
		)
	).toEqual(day);
});

it('earns both transitions from real trades and continues an intact V4 journal', () => {
	let game = start();
	const entries: Entry[] = [];
	for (const product of outletRules.kiosk.products) {
		game = apply(
			game,
			{
				kind: 'price',
				productId: product.id,
				retailCents: Math.round(product.marketCents + product.costCents / 2),
			},
			1,
			entries
		).game;
	}
	while (developmentQuote(game, 'upgrade', 1).error) {
		expect(game.day).toBeLessThan(30);
		const lines = outletRules.kiosk.products.flatMap((product) => {
			const quantity =
				product.baseDemand * 2 -
				(game.outlets[0].stock.find((row) => row.productId === product.id)?.quantity ?? 0);
			return quantity > 0
				? [{ productId: product.id, quantity, unitCents: product.costCents }]
				: [];
		});
		game = apply(game, { kind: 'buy', lines }, 1, entries).game;
		game = apply(game, { kind: 'advance', day: game.day }, 1, entries).game;
	}
	expect(game.day).toBe(16);
	const {
		outlets: [first],
		expansionCents,
		rules,
		adaptFromRevision,
		forecasts,
		forecastBasis,
		economyVersion,
		marketingCents,
		freePlay,
		campaign,
		...old
	} = snapshot(game);
	const { openedDay, ...outlet } = first;
	const original = decodeGuest({ ...old, format: 4, outlet, operations: entries.map(entryCore) });
	if (!original) throw Error('Missing migrated V4');
	expect(original.game).toMatchObject({
		...old,
		reports: game.reports,
		adaptFromRevision: game.revision,
	});
	game = original.game;
	entries.splice(0, entries.length, ...original.entries);
	const priorHistory = original.commands.flatMap((item) => item.commandId);
	const priorReports = game.reports;

	game = apply(game, { kind: 'upgrade' }, 1, entries).game;
	expect(game.outlets[0]).toMatchObject({
		id: first.id,
		capacity: 1500,
		rent: { nextDay: first.rent.nextDay, amountCents: 90000 },
	});
	expect(game.outlets[0].stock.slice(0, 14)).toEqual(first.stock);
	expect(
		game.outlets[0].stock
			.slice(14)
			.map((row) => [row.productId, row.quantity, row.totalCostCents, row.retailCents])
	).toEqual([
		['eggs', 0, 0, 270],
		['yogurt', 0, 0, 115],
		['chicken', 0, 0, 430],
		['tea', 0, 0, 250],
		['coffee', 0, 0, 600],
		['toothpaste', 0, 0, 210],
	]);
	game = apply(game, { kind: 'advance', day: game.day }, null, entries).game;
	expect(game.reports.at(-1)?.outlets?.map((row) => row.outletType)).toEqual(['store']);
	expect(game.day).toBe(17);
	game = apply(game, { kind: 'open' }, 2, entries).game;
	expect(game.outlets.map(({ rent }) => rent.nextDay)).toEqual([30, 46]);
	game = apply(game, { kind: 'buy', lines: [bread(50)] }, 2, entries).game;
	const before = game.outlets[0];
	game = apply(game, { kind: 'price', productId: 'bread', retailCents: 140 }, 2, entries).game;
	expect(game.outlets[0]).toEqual(before);
	game = apply(game, { kind: 'advance', day: game.day }, null, entries).game;
	expect(game.day).toBe(18);
	const report = game.reports.at(-1);
	expect(report?.outlets?.map(({ outletId }) => outletId)).toEqual([1, 2]);
	expect(report?.purchases).toBe(report?.outlets?.reduce((sum, row) => sum + row.purchases, 0));
	expect(game.reports.slice(0, priorReports.length)).toEqual(priorReports);
	const restored = decodeGuest(JSON.parse(encodeGuest(game, entries)));
	if (!restored) throw Error('Failed restore');
	expect(restored.game).toEqual(game);
	expect(restored.commands.slice(0, priorHistory.length).map(({ commandId }) => commandId)).toEqual(
		priorHistory
	);
	const finance = localFinance(game, restored.commands, restored.audit, {
		...defaultFilter,
		scope: 2,
	});
	expect(finance.total?.expansion).toBe('800000');
	expect(finance.total?.net).toBe(String(confirmedProfit(game)));
	expect(finance.period?.expansion).toBe('500000');
	expect(finance.operations.every((row) => row.outletId === 2)).toBe(true);

	const tampered = snapshot(structuredClone(game));
	const source = tampered.outlets[1]?.stock[0];
	const target = tampered.outlets[0].stock[0];
	if (!source || !target) throw Error('Missing bread');
	source.quantity -= 10;
	source.totalCostCents -= 1000;
	target.quantity += 10;
	target.totalCostCents += 1000;
	const mismatch = inspectGuest({ ...tampered, operations: entries });
	expect(mismatch?.audit.differences.map(({ field }) => field)).toEqual([
		'outlet.1.stockQuantity',
		'outlet.1.stockCost',
		'outlet.2.stockQuantity',
		'outlet.2.stockCost',
	]);
});
