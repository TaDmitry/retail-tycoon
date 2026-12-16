import {
	catalog,
	defaultEventFilter,
	defaultFilter,
	environmentEconomyVersion,
	type EventFilter,
	type FinanceFilter,
	type Game,
	marketingOffers,
	type Report,
} from '@retail-tycoon/game-core';
import { useState } from 'react';

import { readEvents } from '@/features/game/session';
import type en from '@/shared/messages/en';
import { Button } from '@/shared/ui';

import { Figures } from './FinanceHistory';
import styles from './GameWorkspace.module.scss';
import { moneyFormatter } from './money';
import { useJournalPage } from './useJournalPage';

type Copy = typeof en.home.game;

export function DailyEnvironment({
	report,
	copy,
	locale,
	openEvents,
}: {
	report: Report;
	copy: Copy;
	locale: string;
	openEvents: () => void;
}) {
	const active = report.environment ?? [];
	const event = copy.events;
	const lang = locale === 'ru' ? 'ru' : 'en';
	const money = moneyFormatter(locale);
	const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });
	return (
		<section
			className={styles.featurePaper}
			aria-labelledby='day-environment-title'
		>
			<h3 id='day-environment-title'>{event.dayTitle}</h3>
			{active.length ? (
				active.map((row) => (
					<div
						className={styles.featurePaperInner}
						key={row.outletId}
					>
						<h4>
							{copy.outlet} {row.outletId}
						</h4>
						<Figures
							items={[
								[event.traffic, percent.format(row.trafficBps / 10_000)],
								[
									copy.marketing,
									row.offerId ? marketingOffers[row.offerId].name[lang] : copy.ads.noneShort,
								],
								[event.label, row.event ? event.name[row.event] : event.noneDay],
								...(row.cashLossCents
									? [[event.cashLoss, money(row.cashLossCents)] as [string, string]]
									: []),
								...(row.stockLossCents
									? [[event.stockLoss, money(row.stockLossCents)] as [string, string]]
									: []),
							]}
						/>
						{row.event && <p>{event.explanation[row.event]}</p>}
					</div>
				))
			) : (
				<p>{event.noneDay}</p>
			)}
			{active.some((row) => row.event) && (
				<Button
					text={event.journal}
					onClick={openEvents}
				/>
			)}
		</section>
	);
}

export function EventJournal({
	copy,
	locale,
	mode,
	game,
	viewPurchase,
}: {
	copy: Copy;
	locale: string;
	mode: 'guest' | 'account';
	game: Game;
	viewPurchase: (filter: FinanceFilter) => void;
}) {
	const [filter, setFilter] = useState<EventFilter>(defaultEventFilter);
	const text = copy.events;
	const lang = locale === 'ru' ? 'ru' : 'en';
	const money = moneyFormatter(locale);
	const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });
	const { view, feedback, pagination } = useJournalPage(
		readEvents,
		mode,
		game,
		filter,
		setFilter,
		copy,
		text
	);
	return (
		<section
			className={styles.inventory}
			aria-labelledby='event-journal-title'
		>
			<div className={styles.sectionHeader}>
				<p className={styles.eyebrow}>{copy.journal}</p>
				<h2
					id='event-journal-title'
					tabIndex={-1}
				>
					{text.journal}
				</h2>
				<p>{text.intro}</p>
			</div>
			<div className={styles.filters}>
				<label>
					{copy.finance.outlet}
					<select
						value={filter.scope}
						onChange={(event) => {
							const value = event.currentTarget.value;
							setFilter({ scope: value === 'all' ? value : Number(value), page: 1 });
						}}
					>
						<option value='all'>{copy.all}</option>
						{game.outlets.map((outlet) => (
							<option
								key={outlet.id}
								value={outlet.id}
							>
								{copy[outlet.type]} {outlet.id}
							</option>
						))}
					</select>
				</label>
			</div>
			{feedback}
			{view?.audit.status === 'limited' && <p role='status'>{copy.finance.limited}</p>}
			{view?.audit.status === 'mismatch' && <p role='alert'>{copy.inconsistent}</p>}
			{view?.entries.length === 0 && (
				<p>{game.economyVersion === environmentEconomyVersion ? text.none : text.legacy}</p>
			)}
			{view && view.entries.length > 0 && (
				<ul className={styles.financeHistory}>
					{view.entries.map((row) => {
						const { operationId, stockLoss, day, outletId } = row;
						const impact =
							view.audit.status !== 'mismatch'
								? game.reports[day - 1]?.environment?.find((env) => env.outletId === outletId)
								: undefined;
						const details: [string, string | number][] = [];
						if (impact) details.push([text.traffic, percent.format(impact.trafficBps / 10_000)]);
						if (row.cashLossCents > 0) details.push([text.cashLoss, money(row.cashLossCents)]);
						if (stockLoss) {
							const product = catalog.find((item) => item.id === stockLoss.productId);
							details.push(
								[text.product, product?.name[lang] ?? stockLoss.productId],
								[copy.quantity, stockLoss.quantity],
								[text.stockLoss, money(stockLoss.costCents)]
							);
						}
						if (row.delayedContracts.length > 0)
							details.push([text.delayed, row.delayedContracts.length]);
						return (
							<li key={row.id}>
								<details className={styles.financeDetails}>
									<summary>
										{copy.day} {day} · {copy.outlet} {outletId} · {text.name[row.kind]}
									</summary>
									<p>{text.explanation[row.kind]}</p>
									{details.length > 0 && <Figures items={details} />}
									{operationId && (
										<Button
											text={text.operation}
											onClick={() => {
												viewPurchase({
													...defaultFilter,
													query: operationId,
													from: day,
													to: day,
													scope: outletId,
													type: 'event-loss',
												});
											}}
										/>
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
