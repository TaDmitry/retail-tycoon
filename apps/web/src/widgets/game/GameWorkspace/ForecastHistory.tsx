import { type AdaptationFilter, type FinanceFilter, type Game } from '@retail-tycoon/game-core';
import { useState } from 'react';

import { readAdaptation } from '@/features/game/session';
import type en from '@/shared/messages/en';

import { AutomationDetails } from './AutomationHistory';
import { Figures } from './FinanceHistory';
import { forecastFormatter } from './forecastFormat';
import styles from './GameWorkspace.module.scss';
import { useJournalPage } from './useJournalPage';

export function ForecastHistory({
	game,
	mode,
	locale,
	copy,
	outletId,
	productId,
	viewPurchase,
}: {
	game: Game;
	mode: 'guest' | 'account';
	locale: string;
	copy: typeof en.home.game;
	outletId: number;
	productId: string;
	viewPurchase: (filter: FinanceFilter) => void;
}) {
	const [filter, setFilter] = useState<AdaptationFilter>({ outletId, productId, page: 1 });
	const text = copy.adapt;
	const { view, feedback, pagination } = useJournalPage(
		readAdaptation,
		mode,
		game,
		filter,
		setFilter,
		copy,
		text
	);
	const fmt = forecastFormatter(locale);
	const eventNames = {
		start: text.start,
		reset: text.resetEvent,
		upgrade: text.upgrade,
		open: text.open,
	};
	return (
		<section
			className={styles.inventory}
			aria-labelledby='forecast-history-heading'
		>
			<h4 id='forecast-history-heading'>{text.history}</h4>
			{feedback}
			{view?.audit.status === 'mismatch' && <p role='alert'>{copy.inconsistent}</p>}
			{view && !view.entries.length && <p>{text.noRows}</p>}
			{Boolean(view?.entries.length) && (
				<ul className={styles.financeHistory}>
					{view?.entries.map((entry) => {
						const observation = entry.type === 'observation' ? entry : undefined;
						const decision = observation?.decision;
						return (
							<li key={entry.id}>
								<details className={styles.financeDetails}>
									<summary>
										{copy.day} {entry.day} ·{' '}
										{entry.type === 'observation'
											? text.observation +
												' · ' +
												fmt(entry.previousScaled) +
												' → ' +
												fmt(entry.nextScaled)
											: eventNames[entry.type]}
									</summary>
									<Figures
										items={[
											[text.epoch, entry.epoch],
											[text.initial, fmt(entry.initialScaled)],
											...(observation
												? ([
														[text.source, text.fromDemand],
														[text.potential, observation.demand],
														[text.sold, observation.sold],
														[text.unmet, observation.unmet],
													] satisfies [string, string | number][])
												: []),
										]}
									/>
									{observation && <p>{observation.unmet > 0 ? text.deficit : text.update}</p>}
									{decision?.adaptive && (
										<>
											<h5>{text.decision}</h5>
											<p>{copy.restock.reasons[decision.reason]}</p>
											<AutomationDetails
												entry={decision}
												copy={copy}
												locale={locale}
												viewPurchase={viewPurchase}
											/>
										</>
									)}
								</details>
							</li>
						);
					})}
				</ul>
			)}
			{pagination}
		</section>
	);
}
