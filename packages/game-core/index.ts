export const FORMAT = 1;
const start = { campaignDays: 365, capitalCents: 1_000_000, personalCents: 0, day: 1 } as const;
export function createGame(id: string, seed: string) {
	return {
		format: FORMAT,
		id,
		revision: 1,
		seed,
		start: { ...start },
		day: start.day,
		status: 'active',
		stage: 'kiosk',
		businessCents: start.capitalCents,
		personalCents: start.personalCents,
		outlet: { id: 1, type: 'kiosk', tenure: 'rented' },
		stock: [],
		operations: [],
	} as const;
}
export type Game = ReturnType<typeof createGame>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
// Only the initial position is reachable in format 1. JSONB can reorder keys.
function matches(value: unknown, expected: unknown): boolean {
	if (Array.isArray(expected)) return Array.isArray(value) && value.length === 0;
	if (typeof expected !== 'object' || expected === null) return value === expected;
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
	return (
		Object.keys(value).length === Object.keys(expected).length &&
		Object.entries(expected).every(
			([key, item]) =>
				Object.hasOwn(value, key) && matches((value as Record<string, unknown>)[key], item)
		)
	);
}
export function isGame(value: unknown): value is Game {
	return (
		typeof value === 'object' &&
		value !== null &&
		'id' in value &&
		typeof value.id === 'string' &&
		uuid.test(value.id) &&
		'seed' in value &&
		typeof value.seed === 'string' &&
		uuid.test(value.seed) &&
		matches(value, createGame(value.id, value.seed))
	);
}
export function version(game: Game) {
	return game.id + ':' + String(game.revision);
}
