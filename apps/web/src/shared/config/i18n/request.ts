import { notFound } from 'next/navigation';
import { locale } from 'next/root-params';
import { hasLocale } from 'next-intl';
import { getRequestConfig } from 'next-intl/server';

import en from '@/shared/messages/en';
import ru from '@/shared/messages/ru';

import { routing } from './routing';

const messages = { en, ru };

export default getRequestConfig(async () => {
	const requested = await locale();
	if (!hasLocale(routing.locales, requested)) notFound();
	return { locale: requested, messages: messages[requested] };
});
