import { expect, it } from 'vitest';

import { moneyFormatter } from './money';
it('formats losses including sub-dollar amounts and preserves the last cent', () => {
	const usd = moneyFormatter('en');
	expect(usd(-1)).toBe('-$0.01');
	expect(usd(-125)).toBe('-$1.25');
	expect(usd(Number.MAX_SAFE_INTEGER)).toBe('$90,071,992,547,409.91');
});
