import {
	type AutomationRule,
	lineCost,
	type Product,
	type TradingOutlet,
} from '@retail-tycoon/game-core';
import { useState } from 'react';

import type en from '@/shared/messages/en';
import { Button, Field, Input, Modal } from '@/shared/ui';

import styles from './GameWorkspace.module.scss';
import { moneyFormatter } from './money';
import type { Controls } from './Trade';

function initialLimit(cents: number | null | undefined, locale: string) {
	if (!cents) return '';
	const digits = String(cents).padStart(3, '0');
	return digits.slice(0, -2) + (locale === 'ru' ? ',' : '.') + digits.slice(-2);
}

function limit(value: string) {
	if (!value.trim()) return null;
	const parts = /^(\d{1,14})(?:[.,](\d{1,2}))?$/u.exec(value.trim());
	if (!parts?.[1]) return undefined;
	const cents = Number(parts[1] + (parts[2] ?? '').padEnd(2, '0'));
	return Number.isSafeInteger(cents) && cents > 0 ? cents : undefined;
}

function units(value: string, capacity: number) {
	const count = /^\d{1,4}$/u.test(value) ? Number(value) : 0;
	return count > 0 && count <= capacity ? count : 0;
}

export function RuleEditor({
	rule,
	products,
	outlet,
	copy,
	locale,
	controls,
	close,
}: {
	rule: AutomationRule | null;
	products: readonly Product[];
	outlet: TradingOutlet;
	copy: typeof en.home.game;
	locale: string;
	controls: Controls;
	close: () => void;
}) {
	const text = copy.restock;
	const lang = locale === 'ru' ? 'ru' : 'en';
	const money = moneyFormatter(locale);
	const [productId, setProductId] = useState(rule?.productId ?? products[0]?.id);
	const [values, setValues] = useState({
		threshold: rule ? String(rule.threshold) : '',
		quantity: rule ? String(rule.quantity) : '',
		maxUnit: initialLimit(rule?.maxUnitCents, lang),
		maxBudget: initialLimit(rule?.maxBudgetCents, lang),
	});
	const product = products.find((item) => item.id === productId);
	const stock = outlet.stock.find((item) => item.productId === productId);
	if (!product || !stock) return null;

	const threshold = units(values.threshold, outlet.capacity);
	const quantity = units(values.quantity, outlet.capacity);
	const maxUnitCents = limit(values.maxUnit);
	const maxBudgetCents = limit(values.maxBudget);
	const valid =
		threshold > 0 && quantity > 0 && maxUnitCents !== undefined && maxBudgetCents !== undefined;
	const cancel = () => {
		controls.clear();
		close();
	};
	const range = '1–' + String(outlet.capacity);
	const cost = quantity
		? lineCost({ productId: product.id, quantity, unitCents: product.costCents })
		: null;
	return (
		<Modal
			aria-labelledby='rule-title'
			withBackground
			closeOnBackdropClick={false}
			preventClose={controls.pending}
			instantClose
			setIsModalOpened={cancel}
			classNameContent={styles.modal}
		>
			<form
				className={styles.form}
				onSubmit={(event) => {
					event.preventDefault();
					if (controls.busy || !valid) return;
					controls.submit(
						{
							kind: 'rule',
							productId: product.id,
							threshold,
							quantity,
							maxUnitCents,
							maxBudgetCents,
							enabled: rule?.enabled ?? true,
						},
						close
					);
				}}
			>
				<h2 id='rule-title'>{rule ? text.edit : text.create}</h2>
				<div className={styles.filters}>
					<label>
						{text.product}
						<select
							value={product.id}
							disabled={Boolean(rule) || controls.pending}
							onChange={(event) => {
								controls.clear();
								setProductId(event.currentTarget.value);
							}}
						>
							{products.map((item) => (
								<option
									key={item.id}
									value={item.id}
								>
									{item.name[lang]}
								</option>
							))}
						</select>
					</label>
					<span>
						{copy[outlet.type]} {outlet.id} · {text.stock}: {stock.quantity}
					</span>
				</div>
				<div className={styles.ruleFields}>
					{(['threshold', 'quantity', 'maxUnit', 'maxBudget'] as const).map((name) => {
						const required = name === 'quantity' || name === 'threshold';
						const id = 'rule-' + name;
						const invalid = required
							? values[name] && !units(values[name], outlet.capacity)
							: limit(values[name]) === undefined;
						return (
							<Field
								key={name}
								label={text[name]}
								htmlFor={id}
								required={required}
							>
								<Input
									id={id}
									required={required}
									disabled={controls.pending}
									inputMode={required ? 'numeric' : 'decimal'}
									placeholder={required ? range : text.noLimit}
									value={values[name]}
									error={
										invalid ? (required ? text.whole + ' ' + range : text.positive) : undefined
									}
									onChange={(event) => {
										controls.clear();
										setValues({ ...values, [name]: event.currentTarget.value });
									}}
								/>
							</Field>
						);
					})}
				</div>
				<strong aria-live='polite'>
					{text.estimate}:{' '}
					{cost === null ? (
						'–'
					) : (
						<>
							{quantity} × {money(product.costCents)} = {money(cost)}
						</>
					)}
				</strong>
				<small>{text.preview}</small>
				{controls.feedback}
				<Button
					className={styles.primary}
					type='submit'
					disabled={!valid || controls.busy}
					text={controls.pending ? copy.busy : text.save}
				/>
				<Button
					text={copy.cancel}
					disabled={controls.pending}
					onClick={cancel}
				/>
			</form>
		</Modal>
	);
}
