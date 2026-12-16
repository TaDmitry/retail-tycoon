// From the repository root: node apps/web/scripts/measure-adaptation.ts
import assert from 'node:assert/strict';

import {
	availableBusiness,
	createGame,
	decodeGuest,
	developmentQuote,
	encodeGuest,
	type Entry,
	execute,
	type Intent,
	localAdaptation,
	operationRows,
	outletRules,
	pack,
	reconcile,
} from '@retail-tycoon/game-core';

const seed = '00000000-0000-4000-8000-000000000001';
const id = '00000000-0000-4000-8000-000000000002';

function median(numbers: number[], digits = 2) {
	const sorted = numbers.toSorted((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	const left = sorted[middle - Number(sorted.length % 2 === 0)];
	const right = sorted[middle];
	assert(left !== undefined && right !== undefined);
	return Number(((left + right) / 2).toFixed(digits));
}

function measure(check: () => void, repeats = 1, digits = 2) {
	const times = [];
	for (let i = 0; i < 13; i++) {
		const start = performance.now();
		for (let sample = 0; sample < repeats; sample++) check();
		if (i >= 2) times.push((performance.now() - start) / repeats);
	}
	return median(times, digits);
}

// Repeat the V6 two-store path; replace manual replenishment for only the first N products.
function campaign(perStore: number, mode: 'fixed' | 'adaptive') {
	let game = createGame(id, seed);
	const entries: Entry[] = [];
	const times: number[] = [];
	let observations = 0,
		updates = 0,
		adaptiveBuys = 0,
		resets = 0;

	function send(intent: Intent, outletId: number | null) {
		const cmd = {
			...intent,
			commandId: '10000000-0000-4000-8000-' + String(game.revision).padStart(12, '0'),
			gameId: game.id,
			revision: game.revision,
			outletId,
		};
		const start = performance.now();
		const result = execute(game, cmd);
		if ('error' in result) throw Error(intent.kind + ': ' + result.error);

		if (intent.kind === 'advance' && result.effect.kind === 'advance') {
			times.push(performance.now() - start);
			observations +=
				result.effect.outlets?.reduce((sum, { lines }) => sum + lines.length, 0) ??
				result.effect.lines.length;
			updates +=
				result.effect.adaptation?.reduce((sum, outlet) => sum + outlet.updates.length, 0) ?? 0;
			adaptiveBuys +=
				result.effect.automation?.filter((check) => check.adaptive && check.reason === 'purchased')
					.length ?? 0;
		}
		if (intent.kind === 'reset-adaptation') resets++;
		game = result.game;
		entries.push(pack(cmd, result.effect));
	}

	while (game.status === 'active') {
		if (!developmentQuote(game, 'upgrade', 1).error) send({ kind: 'upgrade' }, 1);
		else if (!developmentQuote(game, 'open', 2).error) send({ kind: 'open' }, 2);
		if (game.day === 180) send({ kind: 'reset-adaptation' }, 1);

		for (const outlet of game.outlets) {
			let budget = availableBusiness(game);
			const products = outletRules[outlet.type].products;
			const lines = [];
			for (const [index, product] of products.entries()) {
				const productId = product.id;
				const row = outlet.stock.find((item) => item.productId === productId);
				assert(row);
				const unitCents = product.costCents;
				const retailCents = Math.round(product.marketCents + unitCents / 2);
				if (row.retailCents !== retailCents)
					send({ kind: 'price', productId, retailCents }, outlet.id);
				const target = (outlet.type === 'kiosk' ? 2 : 3) * product.baseDemand;
				if (game.stage === 'chain' && index < perStore) {
					if (game.day === game.outlets[1]?.openedDay) {
						send(
							{
								kind: 'rule',
								productId,
								threshold: target,
								quantity: target,
								enabled: true,
								maxUnitCents: unitCents,
								maxBudgetCents: mode === 'fixed' ? unitCents * target : null,
								mode,
								coverageDays: 3,
							},
							outlet.id
						);
					}
					continue;
				}
				const quantity = Math.min(target - row.quantity, Math.floor(budget / unitCents));
				if (quantity > 0) {
					lines.push({ productId, quantity, unitCents });
					budget -= quantity * unitCents;
				}
			}
			if (lines.length) send({ kind: 'buy', lines }, outlet.id);
		}
		send({ kind: 'advance', day: game.day }, null);
	}

	assert.equal(game.status, 'complete');
	assert.equal(game.outlets[1]?.openedDay, 17);
	assert.equal(times.length, 365);
	const raw = encodeGuest(game, entries);
	const restore = () => {
		const saved = decodeGuest(JSON.parse(raw));
		assert(saved?.audit.status === 'balanced');
		return saved;
	};
	const saved = restore();
	assert.deepEqual(saved.game, game);
	const operations = saved.commands.flatMap(operationRows);
	const checks = game.reports.reduce((sum, row) => sum + (row.automation?.checked ?? 0), 0);
	const bought = game.reports.reduce((sum, row) => sum + (row.automation?.purchased ?? 0), 0);
	assert.equal(checks, (365 - 17 + 1) * perStore * 2);
	assert.equal(bought, operations.filter((op) => op.source === 'automation').length);

	if (perStore) assert(bought > 0 && bought < checks);
	assert.equal(observations, 14_190);
	assert.equal(updates, observations);
	assert.equal(resets, 1);
	assert.equal(adaptiveBuys, mode === 'adaptive' ? bought : 0);
	const scope = { outletId: 1, productId: 'bread' };
	const project = (page: number) =>
		localAdaptation(game, saved.commands, saved.audit, { ...scope, page });
	const first = project(1);
	assert.equal(first.count, 368); // 365 observations + start + upgrade + reset.
	assert.equal(first.entries.length, 25);
	const lastPage = Math.ceil(first.count / 25);
	const last = project(lastPage);
	assert.equal(last.entries.length, 18);
	const projectMs = (page: number) =>
		measure(
			() => {
				assert.equal(project(page).count, first.count);
			},
			101,
			3
		);

	return {
		mode,
		rules: perStore * 2,
		observations,
		updates,
		resets,
		adaptiveBuys,
		commands: entries.length,
		checks,
		bought,
		skipped: checks - bought,
		effects: operations.length,
		bytes: Buffer.byteLength(raw),
		dayMs: median(times.slice(-300)),
		restoreMs: measure(restore),
		historyFirstMs: projectMs(1),
		historyLastMs: projectMs(lastPage),
		reconcileMs: measure(() => {
			assert.equal(reconcile(game, saved.commands).audit.status, 'balanced');
		}),
	};
}

console.log(process.version, seed);
for (const [count, mode] of [
	[0, 'fixed'],
	[4, 'fixed'],
	[4, 'adaptive'],
	[20, 'adaptive'],
] as const)
	console.log(campaign(count, mode));
