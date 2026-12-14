import { type Command, type Effect, execute, isCommand } from './commands.ts';
import type { DayEffect } from './simulation.ts';
import {
	createGame,
	decodeGame,
	FORMAT,
	type Game,
	matches,
	openingGame,
	record,
	snapshot,
} from './state.ts';

// Run, outlet, day and revision are implicit in the opening position and ordered entries.
export type Entry =
	| [id: string, kind: 'advance', visitors: number, buyers: number, lines: DayEffect['lines']]
	| [id: string, kind: 'buy', lines: [product: string, quantity: number, unit: number][]]
	| [id: string, kind: 'price', product: string, previous: number, next: number];
export function pack(cmd: Command, effect: Effect): Entry {
	if (cmd.kind === 'advance' && effect.kind === 'advance')
		return [cmd.commandId, 'advance', effect.report.visitors, effect.report.buyers, effect.lines];
	if (cmd.kind === 'buy' && effect.kind === 'buy')
		return [
			cmd.commandId,
			'buy',
			cmd.lines.map((line) => [line.productId, line.quantity, line.unitCents]),
		];
	if (cmd.kind === 'price' && effect.kind === 'price')
		return [cmd.commandId, 'price', cmd.productId, effect.previousCents, cmd.retailCents];
	throw new Error('Invalid operation');
}
function unpack(game: Game, entry: Entry): Command {
	const common = {
		gameId: game.id,
		revision: game.revision,
		outletId: game.outlet.id,
		commandId: entry[0],
	};
	if (entry[1] === 'advance') return { ...common, kind: 'advance', day: game.day };
	if (entry[1] === 'buy')
		return {
			...common,
			kind: 'buy',
			lines: entry[2].map(([productId, quantity, unitCents]) => ({
				productId,
				quantity,
				unitCents,
			})),
		};
	return { ...common, kind: 'price', productId: entry[2], retailCents: entry[4] };
}
export function encodeGuest(game: Game, operations: Entry[]) {
	return JSON.stringify({ ...snapshot(game), operations });
}
export function decodeGuest(value: unknown, repeatId?: string) {
	if (!record(value)) return null;
	const { operations, ...state } = value;
	if (value.format !== FORMAT) {
		const game = decodeGame(value);
		return game ? { game, entries: [], prior: undefined } : null;
	}
	if (!Array.isArray(operations) || typeof state.id !== 'string' || typeof state.seed !== 'string')
		return null;
	const origin = state.opening;
	const game = decodeGame({
		...createGame(state.id, state.seed),
		...(record(origin) ? origin : {}),
		opening: origin,
	});
	if (!game) return null;
	const entries: Entry[] = [];
	const seen = new Set<string>();
	let prior: Command | undefined;
	let current = openingGame(game);
	if (current.revision + operations.length !== state.revision) return null;
	try {
		for (const raw of operations as unknown[]) {
			if (!Array.isArray(raw)) return null;
			const cmd = unpack(current, raw as Entry);
			if (!isCommand(cmd) || seen.has(cmd.commandId)) return null;
			seen.add(cmd.commandId);
			if (cmd.commandId === repeatId) prior = cmd;
			const saved = raw as Entry;
			const result = execute(
				current,
				cmd,
				saved[1] === 'advance'
					? { visitors: saved[2], buyers: saved[3], demand: saved[4].map((line) => line[1]) }
					: true
			);
			if ('error' in result) return null;
			const entry = pack(cmd, result.effect);
			if (!matches(raw, entry)) return null;
			entries.push(entry);
			current = result.game;
		}
	} catch {
		return null;
	}
	return matches(state, snapshot(current)) ? { game: current, entries, prior } : null;
}
