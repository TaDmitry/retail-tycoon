import type en from '@/shared/messages/en';

declare module 'next-intl' {
	interface AppConfig {
		Messages: typeof en;
	}
}
