export function moneyFormatter(language: string) {
	const formatter = new Intl.NumberFormat(language, { style: 'currency', currency: 'USD' });
	// Format cents by parts so large safe integer amounts keep their exact fractional cents.
	return function money(cents: number | string | bigint) {
		const signed = BigInt(cents);
		const amount = signed < 0n ? -signed : signed;
		const fraction = String(amount % 100n).padStart(2, '0');
		return formatter
			.formatToParts(signed < 0n ? (amount < 100n ? -0 : -(amount / 100n)) : amount / 100n)
			.map((part) => (part.type === 'fraction' ? fraction : part.value))
			.join('');
	};
}
