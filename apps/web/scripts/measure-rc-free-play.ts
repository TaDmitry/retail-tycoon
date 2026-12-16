import assert from 'node:assert/strict';

import {
	type Command,
	currentEconomyVersion,
	decodeGuest,
	encodeGuest,
	execute,
	hydrate,
	isEconomyVersion,
	marketBand,
	maxGameDay,
	operationRows,
	reconcile,
	snapshot,
} from '@retail-tycoon/game-core';

import { play, scenarioUuid } from './measure-rc-balance.ts';

const profile = Number(process.argv[2] ?? currentEconomyVersion);
assert(isEconomyVersion(profile) && profile >= 3);
const limit = Number(process.argv[3] ?? 2000);
assert(Number.isSafeInteger(limit) && limit > 365);
const { game, entries, metrics } = play(1, 'combined', 0.5, limit, profile);
assert.equal(game.day, limit + 1);
assert.equal(game.status, 'active');
assert.equal(game.freePlay, true);
assert.equal(game.campaign?.day, 365);

const encodeStart = performance.now();
const json = encodeGuest(game, entries);
const encodeMs = performance.now() - encodeStart;
const guestStart = performance.now();
const restored = decodeGuest(JSON.parse(json));
const guestMs = performance.now() - guestStart;
assert(restored?.audit.status === 'balanced');
assert.deepEqual(snapshot(game), snapshot(restored.game));

const accountStart = performance.now();
const account = hydrate(snapshot(game), game.reports);
const hydrateMs = performance.now() - accountStart;
assert(account);
const replayStart = performance.now();
assert.equal(reconcile(account, restored.commands).audit.status, 'balanced');
const accountReplayMs = performance.now() - replayStart;
assert.deepEqual(account.campaign, game.campaign);

const operations = restored.commands.flatMap(operationRows);
assert.equal(new Set(operations.map((x) => x.id)).size, operations.length);
const inventory = operations.reduce((sum, row) => sum + (row.inventoryCents ?? 0), 0);
assert.equal(
	inventory,
	game.outlets.flatMap((o) => o.stock).reduce((sum, row) => sum + row.totalCostCents, 0)
);
const next: Command = {
	kind: 'advance',
	day: game.day,
	outletId: null,
	commandId: scenarioUuid('1', 999999),
	gameId: game.id,
	revision: game.revision,
};
assert.deepEqual(execute(game, { ...next, revision: game.revision - 1 }), { error: 'changed' });
assert.deepEqual(execute(game, { ...next, day: game.day - 1 }), { error: 'changed' });

// A synthetic calendar probe at the supported date limit, not a claim of replaying 2.1 billion days.
// Remove earlier live agreements: using them at this fictional day would fail their dates first.
const atLimit = { ...game, day: maxGameDay };
delete atLimit.campaigns;
delete atLimit.contracts;
assert.deepEqual(execute(atLimit, { ...next, day: maxGameDay }), { error: 'overflow' });
if (profile === currentEconomyVersion) assert.equal(marketBand(atLimit, 'store')?.nextDay, null);
console.log(
	JSON.stringify({
		profile,
		settledDays: limit,
		nextDay: game.day,
		maxGameDay,
		profileMetrics: metrics,
		archivedCampaign: game.campaign,
		compactGuestBytes: Buffer.byteLength(json),
		compactGuestUtf16Bytes: json.length * 2,
		snapshotBytes: Buffer.byteLength(JSON.stringify(snapshot(game))),
		reportBytes: Buffer.byteLength(JSON.stringify(game.reports)),
		operations: operations.length,
		forecastPoints: game.forecasts.map((outlet) => outlet.products.length),
		encodeMs,
		guestMs,
		hydrateMs,
		accountReplayMs,
	})
);
