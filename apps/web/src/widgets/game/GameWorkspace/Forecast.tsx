import {
	coverageDefault,
	type FinanceFilter,
	forecastAlpha,
	forecastOrder,
	type ForecastOutlet,
	type Game,
	lineCost,
	outletRules,
	type TradingOutlet,
} from '@retail-tycoon/game-core';
import { useState } from 'react';

import type en from '@/shared/messages/en';
import { Button, Modal } from '@/shared/ui';

import { Figures } from './FinanceHistory';
import { forecastFormatter } from './forecastFormat';
import { ForecastHistory } from './ForecastHistory';
import styles from './GameWorkspace.module.scss';
import { moneyFormatter } from './money';
import type { Controls } from './Trade';

export function Forecast({
	game,
	outlet,
	forecasts,
	mode,
	locale,
	copy,
	controls,
	viewPurchase,
}: {
	game: Game;
	outlet: TradingOutlet;
	forecasts: ForecastOutlet | undefined;
	mode: 'guest' | 'account';
	locale: string;
	copy: typeof en.home.game;
	controls: Controls;
	viewPurchase: (filter: FinanceFilter) => void;
}) {
	const products = outletRules[outlet.type].products;
	const [selection, setSelection] = useState('');
	const [resetting, setResetting] = useState(false);
	const product = products.find(({ id }) => id === selection) ?? products[0];
	const forecast = forecasts?.products.find(({ productId }) => productId === product?.id);
	const stock = outlet.stock.find(({ productId }) => productId === product?.id);
	const text = copy.adapt;
	if (!forecast || !forecasts || !stock || !product) return <p>{text.unavailable}</p>;
	const money = moneyFormatter(locale);
	const fmt = forecastFormatter(locale);
	const lang = locale === 'ru' ? 'ru' : 'en';
	const rule = game.rules.find(
		(item) =>
			item.outletId === outlet.id && item.productId === product.id && item.mode === 'adaptive'
	);
	const coverage = rule?.coverageDays ?? coverageDefault;
	const { targetStock, quantity } = forecastOrder(
		forecast.forecastScaled,
		coverage,
		stock.quantity
	);
	const cost = lineCost({ productId: product.id, quantity, unitCents: product.costCents });
	const last = forecast.last;
	const close = () => {
		controls.clear();
		setResetting(false);
	};
	return (
		<section
			className={styles.inventory}
			aria-labelledby='forecast-heading'
		>
			<h3 id='forecast-heading'>{text.label}</h3>
			<div className={styles.filters}>
				<label>
					{copy.restock.product}
					<select
						value={product.id}
						onChange={(event) => {
							setSelection(event.currentTarget.value);
						}}
					>
						{products.map(({ id, name }) => (
							<option
								key={id}
								value={id}
							>
								{name[lang]}
							</option>
						))}
					</select>
				</label>
				<span>
					{copy[outlet.type]} {outlet.id}
				</span>
			</div>
			<Figures
				items={[
					[text.initial, fmt(forecast.initialScaled)],
					[text.current, fmt(forecast.forecastScaled)],
					[text.alpha, new Intl.NumberFormat(locale).format(forecastAlpha)],
					[text.count, forecast.count],
					[text.since, forecasts.startedDay],
				]}
			/>
			{last ? (
				<>
					<h4>
						{text.last} · {copy.day} {last.day}
					</h4>
					<Figures
						items={[
							[text.previous, fmt(last.previousScaled)],
							[text.potential, last.demand],
							[text.sold, last.sold],
							[text.unmet, last.demand - last.sold],
							[text.next, fmt(forecast.forecastScaled)],
							[text.source, text.fromDemand],
						]}
					/>
					{last.demand > last.sold && <p>{text.deficit}</p>}
				</>
			) : (
				<p>{text.none}</p>
			)}
			<p>{text.update}</p>
			<h4>{text.recommend}</h4>
			<Figures
				items={[
					[text.coverage, coverage],
					[text.target, targetStock],
					[copy.restock.stock, stock.quantity],
					[copy.restock.quantity, quantity],
					[copy.restock.estimate, money(cost)],
				]}
			/>
			<p>{text.orderExplanation}</p>
			<p>
				{!rule
					? text.noRule
					: !rule.enabled
						? text.inactiveRule
						: stock.quantity >= rule.threshold
							? text.threshold
							: copy.restock.preview}
			</p>
			<p>{text.limitations}</p>
			<div className={styles.filters}>
				<Button
					text={text.reset}
					aria-disabled={controls.busy}
					onClick={() => {
						if (controls.busy) return;
						controls.clear();
						setResetting(true);
					}}
				/>
			</div>
			{!resetting && controls.feedback}
			{resetting && (
				<Modal
					aria-labelledby='forecast-reset-title'
					aria-describedby='forecast-reset-info'
					withBackground
					closeOnBackdropClick={false}
					preventClose={controls.pending}
					instantClose
					setIsModalOpened={close}
					classNameContent={styles.modal}
				>
					<div className={styles.form}>
						<h2 id='forecast-reset-title'>{text.reset}</h2>
						<strong>
							{copy[outlet.type]} {outlet.id}
						</strong>
						<p id='forecast-reset-info'>{text.resetInfo}</p>
						{controls.feedback}
						<Button
							text={controls.pending ? copy.busy : text.confirm}
							className={styles.primary}
							disabled={controls.busy}
							onClick={() => {
								controls.submit({ kind: 'reset-adaptation' }, () => {
									setResetting(false);
								});
							}}
						/>
						<Button
							text={copy.cancel}
							disabled={controls.pending}
							onClick={close}
						/>
					</div>
				</Modal>
			)}
			<ForecastHistory
				key={product.id}
				mode={mode}
				game={game}
				locale={locale}
				copy={copy}
				outletId={outlet.id}
				productId={product.id}
				viewPurchase={viewPurchase}
			/>
		</section>
	);
}
