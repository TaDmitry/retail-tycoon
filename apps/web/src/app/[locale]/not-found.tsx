import { getTranslations } from 'next-intl/server';

import { StoreScene } from '@/features/game/scene';
import { LinkButton, Title } from '@/shared/ui';

import styles from './not-found.module.scss';

export default async function NotFound() {
	const [t, home] = await Promise.all([getTranslations('notFound'), getTranslations('home')]);

	return (
		<main className={styles.screen}>
			<div className={styles.panel}>
				<div className={styles.copy}>
					<p className={styles.brand}>
						<span aria-hidden='true'>RT</span>
						{home('brand.street')}
					</p>
					<p className={styles.code}>404</p>
					<Title className={styles.title}>{t('title')}</Title>
					<p className={styles.description}>{t('description')}</p>
					<LinkButton
						className={styles.home}
						href='/'
						text={t('home')}
					/>
				</div>
				<div
					className={styles.illustration}
					aria-hidden='true'
				>
					<StoreScene
						stage='kiosk'
						shops={[{ id: 1, stocked: 0, customers: 0 }]}
					/>
				</div>
			</div>
		</main>
	);
}
