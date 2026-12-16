import {
	type AutomationRule,
	availableBusiness,
	type FinanceFilter,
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
	const [history, setHistory] = useState(false);
	// undefined closes the dialog; null creates a rule for an unused product.
	const [editing, setEditing] = useState<AutomationRule | null>();
	const text = copy.restock;
	const lang = locale === 'ru' ? 'ru' : 'en';
	const money = moneyFormatter(locale);
	const products = outletRules[outlet.type].products;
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
				{([false, true] as const).map((showHistory) => (
					<Button
						key={String(showHistory)}
						aria-pressed={showHistory === history}
						disabled={controls.pending}
						text={showHistory ? text.history : text.rules}
						onClick={() => {
							controls.clear();
							setHistory(showHistory);
						}}
					/>
				))}
			</div>
			{history ? (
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
							return (
								<li
									key={rule.ruleId}
									className={styles.item}
								>
									<h3>{name}</h3>
									<strong>{rule.enabled ? text.enabled : text.disabled}</strong>
									<dl>
										<dt>{text.stock}</dt>
										<dd>{stock.quantity}</dd>
										<dt>{text.threshold}</dt>
										<dd>{rule.threshold}</dd>
										<dt>{text.quantity}</dt>
										<dd>{rule.quantity}</dd>
										<dt>{text.maxUnit}</dt>
										<dd>{rule.maxUnitCents === null ? text.noLimit : money(rule.maxUnitCents)}</dd>
										<dt>{text.maxBudget}</dt>
										<dd>
											{rule.maxBudgetCents === null ? text.noLimit : money(rule.maxBudgetCents)}
										</dd>
										<dt>{text.estimate}</dt>
										<dd>
											{money(
												lineCost({
													productId: rule.productId,
													quantity: rule.quantity,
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
