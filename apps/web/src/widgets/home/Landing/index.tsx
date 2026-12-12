import { getLocale, getMessages } from 'next-intl/server';

import { APP_LOCALES } from '@/shared/config/i18n/routing';
import { LinkButton, Title } from '@/shared/ui';

import styles from './Landing.module.scss';
import { LandingClient } from './LandingClient';
import { isLandingPreview } from './preview';

const languageNames = { en: 'English', ru: 'Русский' } as const;

export async function LandingPage({ preview }: { preview?: string | string[] }) {
	const [locale, { home: copy }] = await Promise.all([getLocale(), getMessages()]);
	const scenario =
		process.env.NODE_ENV === 'development' && isLandingPreview(preview) ? preview : undefined;
	const languageHref = scenario ? { pathname: '/', query: { landing: scenario } } : '/';

	return (
		<LandingClient
			key={scenario ?? 'landing'}
			copy={copy}
			preview={scenario}
			languages={
				<div
					role='group'
					aria-label={copy.language}
					className={styles.languages}
				>
					{APP_LOCALES.map((language) => (
						<LinkButton
							key={language}
							className={styles.language}
							href={languageHref}
							locale={language}
							lang={language}
							hrefLang={language}
							text={language.toUpperCase()}
							aria-label={languageNames[language]}
							aria-current={locale === language ? 'page' : undefined}
						/>
					))}
				</div>
			}
			intro={
				<>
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
					<Title className={styles.title}>{copy.title}</Title>
					<p className={styles.description}>{copy.description}</p>
				</>
			}
		/>
	);
}
