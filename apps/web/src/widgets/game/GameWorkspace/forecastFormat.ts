import { forecastScale } from '@retail-tycoon/game-core';

export function forecastFormatter(locale: string) {
	const fmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 4 });
	return (scaled: number) => fmt.format(scaled / forecastScale);
}
