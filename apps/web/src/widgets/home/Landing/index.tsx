import { getLocale, getMessages } from 'next-intl/server';

import { APP_LOCALES } from '@/shared/config/i18n/routing';
import { LinkButton, Title } from '@/shared/ui';

import styles from './Landing.module.scss';
import { LandingClient } from './LandingClient';

const languageNames = { en: 'English', ru: 'Русский' } as const;

export async function landingContent(mode?: 'guest' | 'account') {
	const [locale, { home: copy }] = await Promise.all([getLocale(), getMessages()]);
	return {
		copy,
		locale,
		languages: (
			<div
				role='group'
				aria-label={copy.language}
				className={styles.languages}
			>
				{APP_LOCALES.map((language) => (
					<LinkButton
						key={language}
						className={styles.language}
						href={mode ? { pathname: '/', query: { game: mode } } : '/'}
						locale={language}
						lang={language}
						hrefLang={language}
						text={language.toUpperCase()}
						aria-label={languageNames[language]}
						aria-current={locale === language ? 'page' : undefined}
					/>
				))}
			</div>
		),
		intro: (
			<>
				{!mode && (
					<div
						aria-hidden='true'
						className={styles.storefront}
					>
						<div className={styles.shop}>
							<div className={styles.awning} />
							<div className={styles.window} />
							<div className={styles.door} />
						</div>
					</div>
				)}
				<Title className={styles.title}>{copy.title}</Title>
				{!mode && <p className={styles.description}>{copy.description}</p>}
			</>
		),
	};
}

export async function LandingPage() {
	const { copy, languages, intro } = await landingContent();
	return (
		<LandingClient
			copy={copy}
			languages={languages}
			intro={intro}
		/>
	);
}
