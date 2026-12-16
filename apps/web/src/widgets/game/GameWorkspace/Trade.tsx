import {
	availableBusiness,
	averageCostCents,
	categories,
	type FinanceFilter,
	freeSpace,
	type Game,
	type Intent,
	MAX_PRICE_CENTS,
	outletRules,
	priceMetrics,
	type Product,
	quote,
	reservedRent,
	type Stock,
	type TradingOutlet,
} from '@retail-tycoon/game-core';
import { type ReactNode, useState } from 'react';

import type en from '@/shared/messages/en';
import { Button, Input, Modal } from '@/shared/ui';

import styles from './GameWorkspace.module.scss';
import { moneyFormatter } from './money';
import { Suppliers } from './Suppliers';

export interface Controls {
	busy: boolean;
	pending: boolean;
	feedback: ReactNode;
	submit: (intent: Intent, done?: () => void) => void;
	clear: () => void;
}
interface TradeProps {
	copy: typeof en.home.game;
	locale: string;
	controls: Controls;
}
export function Purchases({
	game,
	outlet,
	copy,
	locale,
	controls,
	mode,
	viewPurchase,
}: {
	game: Game;
	outlet: TradingOutlet;
	mode: 'guest' | 'account';
	viewPurchase: (filter: FinanceFilter) => void;
} & TradeProps) {
	const [suppliers, setSuppliers] = useState(game.status !== 'active');
	const [search, setSearch] = useState('');
	const [category, setCategory] = useState('');
	const [values, setValues] = useState<Record<string, string>>({});
	const [review, setReview] = useState(false);
	const money = moneyFormatter(locale);
	const lang = locale === 'ru' ? 'ru' : 'en';
	const items = outletRules[outlet.type].products.map((product) => {
		const value = values[product.id] ?? '';
		const quantity = /^[0-9]{1,6}$/u.test(value) ? Number(value) : 0;
		return { product, value, quantity, invalid: Boolean(value) && quantity === 0 };
	});
	const query = search.trim().toLocaleLowerCase(lang);
	const visible = items.filter(
		({ product }) =>
			(!category || product.category === category) &&
			(product.name[lang].toLocaleLowerCase(lang).includes(query) || product.id.includes(query))
	);
	const selected = items.filter((i) => i.quantity);
	const lines = selected.map(({ product, quantity }) => ({
		productId: product.id,
		unitCents: product.costCents,
		quantity,
	}));
	const order = quote(game, lines, false, outlet);
	const invalid = items.some((i) => i.invalid);
	const hint = invalid
		? copy.quantityError
		: !selected.length
			? copy.selection
			: typeof order === 'string'
				? copy[order]
				: null;
	const total = selected.reduce(
		(sum, { product, quantity }) => sum + product.costCents * quantity,
		0
	);
	const close = () => {
		setReview(false);
		controls.clear();
	};
	return (
		<section
			className={styles.inventory}
			aria-labelledby='purchase-title'
		>
			<h2
				id='purchase-title'
				tabIndex={-1}
			>
				{copy.purchases} · {outlet.type === 'kiosk' ? copy.rented : copy.store}
			</h2>
			<nav
				className={styles.filters}
				aria-label={copy.supply.subviews}
			>
				<Button
					text={copy.supply.manual}
					aria-pressed={!suppliers}
					disabled={game.status !== 'active' || controls.pending}
					onClick={() => {
						controls.clear();
						setSuppliers(false);
					}}
				/>
				<Button
					text={copy.supply.open}
					aria-pressed={suppliers}
					disabled={controls.pending}
					onClick={() => {
						controls.clear();
						setSuppliers(true);
					}}
				/>
			</nav>
			{suppliers ? (
				<Suppliers
					game={game}
					outlet={outlet}
					mode={mode}
					copy={copy}
					locale={locale}
					controls={controls}
					viewPurchase={viewPurchase}
				/>
			) : (
				<>
					<p>
						{copy.balance} {money(game.businessCents)} · {copy.finance.reserved}{' '}
						{money(reservedRent(game))} · {copy.finance.available} {money(availableBusiness(game))}
					</p>
					<p>{copy.world.catalogHelp}</p>
					<div className={styles.filters}>
						<label htmlFor='purchase-search'>
							{copy.search}
							<Input
								id='purchase-search'
								type='search'
								value={search}
								onChange={(event) => {
									setSearch(event.currentTarget.value);
								}}
							/>
						</label>
						<label>
							{copy.category}
							<select
								value={category}
								onChange={(event) => {
									setCategory(event.currentTarget.value);
								}}
							>
								<option value=''>{copy.all}</option>
								{Object.entries(categories).map(([id, names]) => (
									<option
										key={id}
										value={id}
									>
										{names[lang]}
									</option>
								))}
							</select>
						</label>
						<Button
							text={copy.reset}
							onClick={() => {
								setSearch('');
								setCategory('');
							}}
						/>
					</div>
					{visible.length === 0 && <p role='status'>{copy.noResults}</p>}
					<div className={styles.orderBody}>
						<ul className={styles.items}>
							{visible.map(({ product, value, quantity, invalid }) => (
								<li
									key={product.id}
									className={styles.orderItem}
								>
									<div>
										<strong>{product.name[lang]}</strong>
										<small>
											{money(product.costCents)} {copy.unit}
										</small>
									</div>
									<Input
										aria-label={copy.quantity + ' · ' + product.name[lang]}
										placeholder='0'
										onFocus={(event) => {
											const field = event.currentTarget;
											const cart = field.closest('section')?.querySelector('aside');
											if (
												cart &&
												cart.getBoundingClientRect().top < field.getBoundingClientRect().bottom &&
												window.matchMedia('(max-width: 52rem)').matches
											)
												field.scrollIntoView({ block: 'center' });
										}}
										inputMode='numeric'
										maxLength={6}
										value={value}
										hasError={invalid}
										onChange={(event) => {
											controls.clear();
											setValues({ ...values, [product.id]: event.currentTarget.value });
										}}
									/>
									<small>{copy.subtotal}</small>
									<strong>{invalid ? '–' : money(quantity * product.costCents)}</strong>
								</li>
							))}
						</ul>
						<aside
							className={styles.cart}
							aria-label={copy.order}
						>
							<span>
								{copy.balance} <strong>{money(game.businessCents)}</strong> · {copy.space}{' '}
								{freeSpace(outlet)}
							</span>
							{(search || category) && (
								<small>
									{copy.world.selectedLines} · {selected.length}
								</small>
							)}
							<strong aria-live='polite'>
								{copy.total} · {invalid ? '–' : money(total)}
							</strong>
							<Button
								className={styles.primary}
								text={copy.order}
								disabled={invalid || typeof order === 'string' || controls.busy}
								onClick={() => {
									controls.clear();
									setReview(true);
								}}
							/>
							{hint && <small role='status'>{hint}</small>}
						</aside>
					</div>
					{review && (
						<Modal
							aria-label={copy.order}
							setIsModalOpened={close}
							withBackground
							closeOnBackdropClick={false}
							preventClose={controls.busy}
							classNameContent={styles.modal}
						>
							<div className={styles.form}>
								<h2>{copy.order}</h2>
								{selected.map(({ product, quantity }) => (
									<div key={product.id}>
										{product.name[lang]} · {quantity} × {money(product.costCents)} ={' '}
										<strong>{money(quantity * product.costCents)}</strong>
									</div>
								))}
								<strong>
									{copy.total} · {money(total)}
								</strong>
								{controls.feedback}
								<Button
									className={styles.primary}
									text={controls.busy ? copy.busy : copy.confirm}
									disabled={controls.busy}
									onClick={() => {
										controls.submit({ kind: 'buy', lines }, () => {
											setValues({});
											setReview(false);
										});
									}}
								/>
								<Button
									text={copy.cancel}
									disabled={controls.busy}
									onClick={close}
								/>
							</div>
						</Modal>
					)}
				</>
			)}
		</section>
	);
}

function parseCents(value: string) {
	if (!/^\d{1,4}([.,]\d{1,2})?$/u.test(value)) return 0;
	const [whole, fraction = ''] = value.split(/[.,]/u);
	return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}
export function PriceEditor({
	copy,
	locale,
	controls,
	product,
	row,
	referenceCents,
	suggestedCents,
}: TradeProps & { product: Product; row: Stock; referenceCents: number; suggestedCents?: number }) {
	const [value, setValue] = useState<string | null>(null);
	const money = moneyFormatter(locale);
	const average = averageCostCents(row);
	const name = product.name[locale === 'ru' ? 'ru' : 'en'];
	const title = copy.edit + ' · ' + name;
	const cents = parseCents(value ?? '');
	const valid = cents > 0 && cents <= MAX_PRICE_CENTS;
	const inputPrice = (amount: number) =>
		(amount / 100).toFixed(2).replace('.', locale === 'ru' ? ',' : '.');
	const metrics = valid ? priceMetrics(row, cents) : null;
	const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 });
	const close = () => {
		setValue(null);
		controls.clear();
	};
	return (
		<>
			<Button
				text={copy.edit}
				aria-label={title}
				disabled={controls.busy}
				onClick={() => {
					controls.clear();
					setValue(inputPrice(row.retailCents));
				}}
			/>
			{value !== null && (
				<Modal
					aria-label={title}
					withBackground
					setIsModalOpened={close}
					preventClose={controls.busy}
					closeOnBackdropClick={false}
					classNameContent={styles.modal}
				>
					<form
						className={styles.form}
						onSubmit={(event) => {
							event.preventDefault();
							if (valid)
								controls.submit(
									{ kind: 'price', productId: product.id, retailCents: cents },
									() => {
										setValue(null);
									}
								);
						}}
					>
						<h2>{title}</h2>
						<span>
							{suggestedCents === undefined ? copy.market : copy.marketCycle.reference} ·{' '}
							{money(referenceCents)}
						</span>
						<span>
							{copy.retail} · {money(row.retailCents)}
						</span>
						<span>
							{copy.average} · {average === null ? '–' : money(average)}
						</span>
						<label htmlFor='price'>{copy.newPrice}</label>
						<Input
							id='price'
							inputMode='decimal'
							disabled={controls.busy}
							value={value}
							error={valid ? undefined : copy.priceError + ' ' + money(MAX_PRICE_CENTS)}
							onChange={(event) => {
								controls.clear();
								setValue(event.currentTarget.value);
							}}
						/>
						{suggestedCents !== undefined && (
							<div className={styles.featurePaper}>
								<p>
									{copy.marketCycle.suggestion} · <strong>{money(suggestedCents)}</strong>
								</p>
								<p>{copy.marketCycle.disclaimer}</p>
								<Button
									text={copy.marketCycle.use}
									disabled={controls.busy}
									onClick={() => {
										controls.clear();
										setValue(inputPrice(suggestedCents));
									}}
								/>
							</div>
						)}
						<span>
							{copy.markup} ·{' '}
							{typeof metrics?.markup !== 'number' ? '–' : percent.format(metrics.markup)}
						</span>
						<span>
							{copy.margin} · {metrics ? percent.format(metrics.margin) : '–'}
						</span>
						{metrics?.below && <strong role='alert'>{copy.below}</strong>}
						{controls.feedback}
						<Button
							type='submit'
							className={styles.primary}
							disabled={!valid || controls.busy}
							text={controls.busy ? copy.busy : copy.save}
						/>
						<Button
							text={copy.cancel}
							disabled={controls.busy}
							onClick={close}
						/>
					</form>
				</Modal>
			)}
		</>
	);
}
