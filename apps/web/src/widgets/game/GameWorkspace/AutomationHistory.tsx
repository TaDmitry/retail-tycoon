import {
	type AutomationEntry,
	type AutomationFilter,
	catalog,
	defaultAutomationFilter,
	defaultFilter,
	type FinanceFilter,
	type Game,
} from '@retail-tycoon/game-core';
import { useState } from 'react';

import { readAutomation } from '@/features/game/session';
import type en from '@/shared/messages/en';
import { Button } from '@/shared/ui';

import { Figures } from './FinanceHistory';
import { forecastFormatter } from './forecastFormat';
import styles from './GameWorkspace.module.scss';
import { moneyFormatter } from './money';
import { useJournalPage } from './useJournalPage';

export function AutomationDetails({
	entry,
	copy,
	locale,
	viewPurchase,
}: {
	entry: AutomationEntry;
	copy: typeof en.home.game;
	locale: string;
	viewPurchase: (filter: FinanceFilter) => void;
}) {
	const text = copy.restock;
	const adapt = copy.adapt;
	const money = moneyFormatter(locale);
	const fmt = forecastFormatter(locale);
	const { adaptive, day, outletId, operationId } = entry;
	return (
		<>
			<Figures
				items={[
					...(adaptive
						? ([
								[adapt.forecastUsed, fmt(adaptive.forecastScaled)],
								[adapt.coverage, adaptive.coverageDays],
								[adapt.target, adaptive.targetStock],
								[adapt.epoch, adaptive.epoch],
							] satisfies [string, string | number][])
						: []),
					[text.before, entry.stockBefore],
					[text.threshold, entry.threshold],
					[adaptive ? adapt.recommend : text.quantity, entry.quantity],
					[copy.finance.unitPrice, money(entry.unitCents)],
					[copy.total, money(entry.totalCents)],
					[text.maxUnit, entry.maxUnitCents === null ? text.noLimit : money(entry.maxUnitCents)],
					[
						text.maxBudget,
						entry.maxBudgetCents === null ? text.noLimit : money(entry.maxBudgetCents),
					],
					[copy.finance.ruleId, entry.ruleId],
					[copy.finance.commandId, entry.commandId],
				]}
			/>
			{operationId && (
				<Button
					text={text.viewPurchase}
					onClick={() => {
						viewPurchase({
							...defaultFilter,
							type: 'buy',
							query: operationId,
							scope: outletId,
							from: day,
							to: day,
						});
					}}
				/>
			)}
		</>
	);
}

export function AutomationHistory({
	game,
	mode,
	locale,
	copy,
	viewPurchase,
}: {
	game: Game;
	mode: 'guest' | 'account';
	locale: string;
	copy: typeof en.home.game;
	viewPurchase: (filter: FinanceFilter) => void;
}) {
	const [filter, setFilter] = useState<AutomationFilter>(defaultAutomationFilter);
	const text = copy.restock;
	const { view, feedback, pagination } = useJournalPage(
		readAutomation,
		mode,
		game,
		filter,
		setFilter,
		copy,
		text
	);
	const lang = locale === 'ru' ? 'ru' : 'en';
	return (
		<>
			<div className={styles.filters}>
				<label>
					{text.scope}
					<select
						value={filter.scope}
						onChange={(event) => {
							const value = event.currentTarget.value;
							setFilter({ ...filter, scope: value === 'all' ? 'all' : Number(value), page: 1 });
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
				<label>
					{text.result}
					<select
						value={filter.result}
						onChange={(event) => {
							const value = event.currentTarget.value;
							setFilter({
								...filter,
								result: value === 'purchased' || value === 'skipped' ? value : 'all',
								page: 1,
							});
						}}
					>
						<option value='all'>{copy.all}</option>
						<option value='purchased'>{text.purchased}</option>
						<option value='skipped'>{text.skipped}</option>
					</select>
				</label>
			</div>
			{feedback}
			{view?.audit.status === 'mismatch' && <p role='alert'>{copy.inconsistent}</p>}
			{view && !view.entries.length && <p>{text.noChecks}</p>}
			{view && (
				<ul className={styles.financeHistory}>
					{view.entries.map((entry) => {
						const { day, outletId } = entry;
						const product = catalog.find((item) => item.id === entry.productId);
						return (
							<li key={entry.id}>
								<details className={styles.financeDetails}>
									<summary>
										{copy.day} {day} · {copy.outlet} {outletId} · {product?.name[lang]} ·{' '}
										{text.reasons[entry.reason]}
									</summary>
									<AutomationDetails
										entry={entry}
										copy={copy}
										locale={locale}
										viewPurchase={viewPurchase}
									/>
								</details>
							</li>
						);
					})}
				</ul>
			)}
			{pagination}
		</>
	);
}
