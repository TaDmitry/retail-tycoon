import {
	activeAd,
	type Command,
	createGame,
	currentEconomyVersion,
	decodeGuest,
	type Entry,
	execute,
	type Game,
	type Intent,
	operationRows,
	pack,
	reconcile,
	snapshot,
	type VerifiedCommand,
} from '@retail-tycoon/game-core';
import { expect, it } from 'vitest';

const id = '90000000-0000-4000-8000-000000000001';
const seed = '00000000-0000-4000-8000-000000000011';
const advertise = { kind: 'advertise', offerId: 'leaflets', replaceCampaignId: null } as const;

function play(initial: Game) {
	let game = initial;
	const journal: VerifiedCommand[] = [];
	const entries: Entry[] = [];
	function command(intent: Intent, outletId: number | null = 1): Command {
		return {
			...intent,
			outletId,
			gameId: game.id,
			revision: game.revision,
			commandId: '91000000-0000-4000-8000-' + String(game.revision).padStart(12, '0'),
		};
	}
	function accept(intent: Intent, outletId: number | null = 1) {
		const cmd = command(intent, outletId);
		const result = execute(game, cmd);
		if ('error' in result) throw Error(result.error);
		const record = {
			commandId: cmd.commandId,
			revision: result.game.revision,
			day: game.day,
			kind: cmd.kind,
			outletId,
			intent: cmd,
			result: result.effect,
		};
		journal.push(record);
		entries.push(pack(cmd, result.effect));
		game = result.game;
		return record;
	}
	const advance = () => accept({ kind: 'advance', day: game.day }, null);
	const until = (day: number) => {
		while (game.day < day) advance();
	};
	return {
		get game() {
			return game;
		},
		command,
		accept,
		advance,
		until,
		journal,
		entries,
	};
}

it('rejects ads outside the profile, the outlet or the rent reserve without mutating money', () => {
	const fresh = createGame(id, seed);
	expect(fresh.economyVersion).toBe(currentEconomyVersion);
	const run = play(fresh);
	expect(execute(fresh, run.command(advertise, 2))).toEqual({ error: 'product' });
	expect(execute({ ...fresh, businessCents: 39000 }, run.command(advertise))).toEqual({
		error: 'reserve',
	});
	expect(execute({ ...fresh, businessCents: 9999 }, run.command(advertise))).toEqual({
		error: 'funds',
	});
	const old = play(createGame(id, seed, 2));
	expect(execute(old.game, old.command(advertise))).toEqual({ error: 'marketingUnavailable' });
	expect(fresh.businessCents).toBe(1000000);
	expect(fresh.marketingCents).toBe(0);
});

it('loads a V8 profile-2 journal, keeps its historical marker, and does not add future events', () => {
	const old = play(createGame(id, seed, 2));
	old.until(13);
	const { marketingCents, ...v8 } = snapshot(old.game);
	const original = JSON.stringify({ ...v8, format: 8, operations: old.entries });
	const restored = decodeGuest(JSON.parse(original));
	expect(restored?.game).toEqual(old.game);
	expect(restored?.commands).toEqual(old.journal);
	const first = old.journal[0];
	expect(first?.result.economyStart).toBe(2);
	const control = old.advance();
	expect(control.result).not.toHaveProperty('events');
	expect(control.result).not.toHaveProperty('report.environment');
	expect(reconcile(old.game, old.journal).audit.status).toBe('balanced');
});

it('delays only the scheduled delivery, retaining its original cadence and one debit', () => {
	const run = play(createGame(id, seed));
	run.until(22);
	const made = run.accept({ kind: 'supply-contract', productId: 'bread', quantity: 75 });
	run.until(25);
	const delay = run.advance();
	expect(delay.result).toMatchObject({
		events: [{ kind: 'delivery-delay', delayedContracts: [made.commandId] }],
		deliveries: [{ contractId: made.commandId, dueDay: 25, nextDay: 26, reason: 'delay' }],
	});
	expect(operationRows(delay).some((row) => row.type === 'buy')).toBe(false);
	const paid = run.advance();
	expect(paid.result).toMatchObject({
		deliveries: [
			{
				contractId: made.commandId,
				dueDay: 26,
				nextDay: 28,
				reason: 'purchased',
			},
		],
	});
	expect(operationRows(paid).filter((row) => row.type === 'buy')).toMatchObject([
		{ id: paid.commandId + ':-80', quantity: 75, outflow: 6750, source: 'contract' },
	]);
	expect(reconcile(run.game, run.journal).audit.status).toBe('balanced');
});

it('preserves day-365 outcome while supplies, ads and adaptive play continue into day 369', () => {
	const run = play(createGame(id, seed));
	run.until(362);
	run.accept(advertise);
	run.accept({ kind: 'supply-contract', productId: 'bread', quantity: 75 });
	run.accept({
		kind: 'rule',
		productId: 'bread',
		quantity: 80,
		threshold: 30,
		mode: 'adaptive',
		coverageDays: 3,
		maxUnitCents: null,
		maxBudgetCents: null,
		enabled: true,
	});
	run.until(365);
	const terminal = run.advance();
	expect(run.game).toMatchObject({
		status: 'complete',
		day: 365,
		campaign: { result: 'lost', day: 365 },
	});
	expect(terminal.result).toMatchObject({ report: { supplierSpendCents: 6750 } });
	const archived = run.game.campaign;
	run.accept({ kind: 'continue-free-play' }, null);
	run.until(368);
	run.advance();
	expect(run.game).toMatchObject({
		status: 'active',
		day: 369,
		freePlay: true,
		campaign: archived,
	});
	expect(activeAd(run.game, 1)?.offerId).toBe('leaflets');
	expect(run.game.reports[367]?.supplierSpendCents).toBe(6750);
	expect(reconcile(run.game, run.journal).audit.status).toBe('balanced');
});
