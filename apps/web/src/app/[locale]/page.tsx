import { getLocale, getTranslations } from 'next-intl/server';

import { PreviewDialog } from '@/features/foundation/PreviewDialog';
import { APP_LOCALES } from '@/shared/config/i18n/routing';
import { Card, CardContent, CardHeader, LinkButton } from '@/shared/ui';

import styles from './home.module.scss';

const languageNames = { en: 'English', ru: 'Русский' } as const;

export default async function HomePage() {
	const [t, locale] = await Promise.all([getTranslations('home'), getLocale()]);
	return (
		<div className={styles.shell}>
			<header className={styles.header}>
				<nav
					className={styles.languages}
					aria-label={t('language')}
				>
					{APP_LOCALES.map((language) => (
						<LinkButton
							key={language}
							href='/'
							locale={language}
							lang={language}
							hrefLang={language}
							text={languageNames[language]}
							aria-current={locale === language ? 'page' : undefined}
						/>
					))}
				</nav>
			</header>
			<main className={styles.main}>
				<h1>{t('title')}</h1>
				<p className={styles.description}>{t('description')}</p>
				<section
					className={styles.preview}
					aria-labelledby='foundation-heading'
				>
					<Card>
						<CardHeader>
							<h2 id='foundation-heading'>{t('previewTitle')}</h2>
						</CardHeader>
						<CardContent>
							<p>{t('previewBody')}</p>
							<PreviewDialog
								title={t('details')}
								description={t('detailsBody')}
								close={t('close')}
							/>
						</CardContent>
					</Card>
				</section>
			</main>
		</div>
	);
}
