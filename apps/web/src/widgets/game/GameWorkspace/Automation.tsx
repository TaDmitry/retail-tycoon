import {
	type AutomationRule,
	availableBusiness,
	coverageDefault,
	type FinanceFilter,
	forecastOrder,
	freeSpace,
	type Game,
	lineCost,
	outletRules,
	type TradingOutlet,
} from '@retail-tycoon/game-core';
import { useState } from 'react';

import type en from '@/shared/messages/en';
import { Button } from '@/shared/ui';

import { AutomationHistory } from './AutomationHistory';
import { Forecast } from './Forecast';
import styles from './GameWorkspace.module.scss';
import { moneyFormatter } from './money';
import { RuleEditor } from './RuleEditor';
import type { Controls } from './Trade';

export function Automation({
	game,
	outlet,
	mode,
	locale,
	copy,
	controls,
	viewPurchase,
}: {
	game: Game;
	outlet: TradingOutlet;
	mode: 'guest' | 'account';
	locale: string;
	copy: typeof en.home.game;
	controls: Controls;
	viewPurchase: (filter: FinanceFilter) => void;
}) {
	const [section, setSection] = useState<'rules' | 'history' | 'forecast'>('rules');
	// undefined closes the dialog; null creates a rule for an unused product.
	const [editing, setEditing] = useState<AutomationRule | null>();
	const text = copy.restock;
	const lang = locale === 'ru' ? 'ru' : 'en';
	const money = moneyFormatter(locale);
	const products = outletRules[outlet.type].products;
	const forecasts = game.forecasts.find(({ outletId }) => outletId === outlet.id);
	const rules = game.rules.filter((rule) => rule.outletId === outlet.id);
	const unused = products.filter((product) => !rules.some((rule) => rule.productId === product.id));
	const canCreate = !controls.busy && unused.length > 0;
	return (
		<section
			className={styles.inventory}
			aria-labelledby='automation-heading'
		>
			<h2 id='automation-heading'>{copy.automation}</h2>
			<div className={styles.navigation}>
				{(['rules', 'history', 'forecast'] as const).map((view) => (
					<Button
						key={view}
						className={view === 'forecast' ? styles.forecastTab : undefined}
						aria-pressed={view === section}
						disabled={controls.pending}
						text={view === 'forecast' ? copy.adapt.label : text[view]}
						onClick={() => {
							controls.clear();
							setSection(view);
						}}
					/>
				))}
			</div>
			{section === 'forecast' ? (
				<Forecast
					key={outlet.id}
					game={game}
					outlet={outlet}
					forecasts={forecasts}
					mode={mode}
					locale={locale}
					copy={copy}
					controls={controls}
					viewPurchase={viewPurchase}
				/>
			) : section === 'history' ? (
				<AutomationHistory
					game={game}
					mode={mode}
					locale={locale}
					copy={copy}
					viewPurchase={viewPurchase}
				/>
			) : (
				<>
					<div>{text.condition}</div>
					<div className={styles.filters}>
						<Button
							text={text.create}
							className={styles.primary}
							aria-disabled={!canCreate}
							onClick={() => {
								if (!canCreate) return;
								controls.clear();
								setEditing(null);
							}}
						/>
						<span>
							{copy[outlet.type]} {outlet.id} · {copy.space}: {freeSpace(outlet)} ·{' '}
							{copy.finance.available}: {money(availableBusiness(game))}
						</span>
					</div>
					{!rules.length && <p>{text.empty}</p>}
					{!unused.length && <p>{text.complete}</p>}
					{editing === undefined && controls.feedback}
					<ul className={styles.items}>
						{rules.map((rule) => {
							const product = products.find((item) => item.id === rule.productId);
							const stock = outlet.stock.find((row) => row.productId === rule.productId);
							if (!product || !stock) return null;
							const name = product.name[lang];
							const toggle = rule.enabled ? text.disable : text.enable;
							const adaptive = rule.mode === 'adaptive';
							const forecast = forecasts?.products.find(
								({ productId }) => productId === rule.productId
							);
							const coverage = rule.coverageDays ?? coverageDefault;
							const quantity = adaptive
								? forecast &&
									forecastOrder(forecast.forecastScaled, coverage, stock.quantity).quantity
								: rule.quantity;
							return (
								<li
									key={rule.ruleId}
									className={styles.item}
								>
									<h3>{name}</h3>
									<strong>{rule.enabled ? text.enabled : text.disabled}</strong>
									<dl>
										<dt>{copy.adapt.mode}</dt>
										<dd>{adaptive ? copy.adapt.adaptive : copy.adapt.fixed}</dd>
										<dt>{text.stock}</dt>
										<dd>{stock.quantity}</dd>
										<dt>{text.threshold}</dt>
										<dd>{rule.threshold}</dd>
										{adaptive && (
											<>
												<dt>{copy.adapt.coverage}</dt>
												<dd>{coverage}</dd>
											</>
										)}
										<dt>{adaptive ? copy.adapt.recommend : text.quantity}</dt>
										<dd>{quantity ?? copy.finance.noValue}</dd>
										<dt>{text.maxUnit}</dt>
										<dd>{rule.maxUnitCents === null ? text.noLimit : money(rule.maxUnitCents)}</dd>
										<dt>{text.maxBudget}</dt>
										<dd>
											{rule.maxBudgetCents === null ? text.noLimit : money(rule.maxBudgetCents)}
										</dd>
										<dt>{text.estimate}</dt>
										<dd>
											{quantity === undefined
												? copy.finance.noValue
												: money(
														lineCost({
															productId: rule.productId,
															quantity,
															unitCents: product.costCents,
														})
													)}
										</dd>
									</dl>
									<div className={styles.ruleActions}>
										<Button
											text={text.edit}
											aria-label={text.edit + ' · ' + name}
											aria-disabled={controls.busy}
											onClick={() => {
												if (controls.busy) return;
												controls.clear();
												setEditing(rule);
											}}
										/>
										<Button
											text={toggle}
											aria-label={toggle + ' · ' + name}
											aria-disabled={controls.busy}
											onClick={() => {
												if (controls.busy) return;
												const { outletId, ruleId, ...settings } = rule;
												controls.submit({ kind: 'rule', ...settings, enabled: !rule.enabled });
											}}
										/>
									</div>
								</li>
							);
						})}
					</ul>
					{editing !== undefined && (
						<RuleEditor
							rule={editing}
							forecasts={forecasts?.products}
							products={editing ? products : unused}
							outlet={outlet}
							copy={copy}
							locale={locale}
							controls={controls}
							close={() => {
								setEditing(undefined);
							}}
						/>
					)}
				</>
			)}
		</section>
	);
}
