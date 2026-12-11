import { defineRouting } from 'next-intl/routing';

export const APP_LOCALES = ['en', 'ru'] as const;
export const DEFAULT_LOCALE = 'en';
export const LOCALE_COOKIE_NAME = 'NEXT_LOCALE';

export type AppLocale = (typeof APP_LOCALES)[number];

export function isAppLocale(value: string): value is AppLocale {
	return APP_LOCALES.includes(value as AppLocale);
}

export const routing = defineRouting({
	locales: APP_LOCALES,
	defaultLocale: DEFAULT_LOCALE,
	localeCookie: {
		name: LOCALE_COOKIE_NAME,
	},
});
