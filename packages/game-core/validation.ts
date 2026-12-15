export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
// JSONB can reorder object keys.
export function matches(value: unknown, expected: unknown): boolean {
	if (Array.isArray(expected))
		return (
			Array.isArray(value) &&
			value.length === expected.length &&
			expected.every((item: unknown, index) => matches(value[index], item))
		);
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

export function record(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
