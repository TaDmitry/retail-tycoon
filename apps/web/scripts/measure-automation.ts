// From the repository root: node apps/web/scripts/measure-automation.ts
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
	operationRows,
	outletRules,
	pack,
	reconcile,
} from '@retail-tycoon/game-core';

const seed = '00000000-0000-4000-8000-000000000001';
const id = '00000000-0000-4000-8000-000000000002';

function median(numbers: number[]) {
	const sorted = numbers.toSorted((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	const left = sorted[middle - Number(sorted.length % 2 === 0)];
	const right = sorted[middle];
	assert(left !== undefined && right !== undefined);
	return Number(((left + right) / 2).toFixed(2));
}

function measure(check: () => void) {
	const times = [];
	for (let i = 0; i < 13; i++) {
		const start = performance.now();
		check();
		if (i >= 2) times.push(performance.now() - start);
	}
	return median(times);
}

// Mirror the V5 two-store run; switch only the first N products per store to fixed-amount rules.
function campaign(perStore: number) {
	let game = createGame(id, seed);
	const entries: Entry[] = [];
	const times: number[] = [];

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
		if (intent.kind === 'advance') times.push(performance.now() - start);
		game = result.game;
		entries.push(pack(cmd, result.effect));
	}

	while (game.status === 'active') {
		if (!developmentQuote(game, 'upgrade', 1).error) send({ kind: 'upgrade' }, 1);
		else if (!developmentQuote(game, 'open', 2).error) send({ kind: 'open' }, 2);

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
								maxBudgetCents: unitCents * target,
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

	return {
		rules: perStore * 2,
		commands: entries.length,
		checks,
		bought,
		skipped: checks - bought,
		effects: operations.length,
		bytes: Buffer.byteLength(raw),
		dayMs: median(times.slice(-300)),
		restoreMs: measure(restore),
		reconcileMs: measure(() => {
			assert.equal(reconcile(game, saved.commands).audit.status, 'balanced');
		}),
	};
}

console.log(process.version, seed);
for (const count of [0, 4, 20]) console.log(campaign(count));
