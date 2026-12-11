import '@/shared/styles/globals.scss';

import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { routing } from '@/shared/config/i18n/routing';

export function generateStaticParams() {
	return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata(): Promise<Metadata> {
	const t = await getTranslations('home');
	return {
		title: t('title'),
		description: t('description'),
		robots: { index: false, follow: false },
	};
}

export default async function LocaleLayout({ children }: { children: ReactNode }) {
	const locale = await getLocale();
	return (
		<html lang={locale}>
			<body>
				<NextIntlClientProvider
					locale={locale}
					messages={null}
				>
					{children}
				</NextIntlClientProvider>
			</body>
		</html>
	);
}
