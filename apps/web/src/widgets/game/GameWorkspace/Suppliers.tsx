import {
	catalog,
	defaultFilter,
	defaultSupplyFilter,
	type FinanceFilter,
	type Game,
	gameEconomy,
	quoteSupply,
	supplierPrograms,
	type SupplierQuote,
	type SupplyContract,
	type SupplyFilter,
	supplyTiers,
	type TradingOutlet,
} from '@retail-tycoon/game-core';
import clsx from 'clsx';
import { useRef, useState } from 'react';

import { readSupplies } from '@/features/game/session';
import type en from '@/shared/messages/en';
import { Button, Input, Modal } from '@/shared/ui';

import { Figures } from './FinanceHistory';
import styles from './GameWorkspace.module.scss';
import { moneyFormatter } from './money';
import type { Controls } from './Trade';
import { useJournalPage } from './useJournalPage';

type Labels = typeof en.home.game;
type Language = 'ru' | 'en';
type ViewPurchase = (filter: FinanceFilter) => void;

function Terms({
	quote,
	dueDay,
	dueLabel,
	locale,
	copy,
}: {
	quote: SupplierQuote;
	dueDay: number;
	dueLabel: string;
	locale: string;
	copy: Labels;
}) {
	const money = moneyFormatter(locale);
	const lang = locale === 'ru' ? 'ru' : 'en';
	const text = copy.supply;
	return (
		<Figures
			rows
			items={[
				[text.supplier, supplierPrograms[quote.supplierId].name[lang]],
				[text.interval, quote.intervalDays],
				[dueLabel, dueDay],
				[
					text.discount,
					new Intl.NumberFormat(locale, { style: 'percent' }).format(quote.discountPercent / 100),
				],
				[text.baseUnit, money(quote.baseUnitCents)],
				[copy.finance.unitPrice, money(quote.unitCents)],
				[
					text.deliveryTotal,
					`${String(quote.quantity)} × ${money(quote.unitCents)} = ${money(quote.totalCents)}`,
				],
			]}
		/>
	);
}

function productName(id: string, lang: Language) {
	return catalog.find((product) => product.id === id)?.name[lang] ?? id;
}

function DeliveryHistory({
	game,
	mode,
	locale,
	copy,
	viewPurchase,
}: {
	game: Game;
	mode: 'guest' | 'account';
	locale: string;
	copy: Labels;
	viewPurchase: ViewPurchase;
}) {
	const [filter, setFilter] = useState<SupplyFilter>(defaultSupplyFilter);
	const text = copy.supply;
	const lang = locale === 'ru' ? 'ru' : 'en';
	const money = moneyFormatter(locale);
	const { view, feedback, pagination } = useJournalPage(
		readSupplies,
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
			aria-labelledby='supplier-history'
		>
			<h3 id='supplier-history'>{text.history}</h3>
			<div className={styles.filters}>
				<label>
					{copy.finance.scope}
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
						<option value='all'>{text.allResults}</option>
						<option value='purchased'>{text.purchased}</option>
						<option value='skipped'>{text.skipped}</option>
					</select>
				</label>
			</div>
			{feedback}
			{view?.audit.status === 'limited' && <p role='status'>{copy.finance.limited}</p>}
			{view?.audit.status === 'mismatch' && <p role='alert'>{copy.finance.mismatch}</p>}
			{view && !view.entries.length && <p>{text.noDeliveries}</p>}
			{view && view.entries.length > 0 && (
				<ul className={styles.financeHistory}>
					{view.entries.map((entry) => {
						const { day, outletId, operationId } = entry;
						return (
							<li key={entry.id}>
								<details className={styles.financeDetails}>
									<summary>
										{copy.day} {day} · {copy.outlet} {outletId} ·{' '}
										{productName(entry.productId, lang)} ·{' '}
										{entry.reason === 'purchased'
											? text.purchased
											: entry.reason === 'delay'
												? text.delayed
												: text.skipped}
									</summary>
									<p>{text.reason[entry.reason]}</p>
									<Terms
										quote={entry}
										dueDay={entry.nextDay}
										dueLabel={text.nextAtTime}
										locale={locale}
										copy={copy}
									/>
									<Figures
										items={[
											[copy.finance.outlet, outletId],
											[text.charged, money(entry.reason === 'purchased' ? entry.totalCents : 0)],
										]}
									/>
									{operationId && (
										<Button
											text={text.viewOperation}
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

type Review =
	{ kind: 'create'; quote: SupplierQuote } | { kind: 'cancel'; contract: SupplyContract };

export function Suppliers({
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
	copy: Labels;
	controls: Controls;
	viewPurchase: ViewPurchase;
}) {
	const products = gameEconomy(game).outlets[outlet.type].products;
	const [productId, setProduct] = useState(products[0]?.id ?? '');
	const [quantity, setQuantity] = useState('');
	const [review, setReview] = useState<Review>();
	const activeHeading = useRef<HTMLHeadingElement>(null);
	const focusActive = () => {
		requestAnimationFrame(() => {
			activeHeading.current?.focus();
		});
	};
	const text = copy.supply;
	const lang = locale === 'ru' ? 'ru' : 'en';
	const qty = /^[0-9]{1,6}$/u.test(quantity) ? Number(quantity) : 0;
	const contracts = (game.contracts ?? []).filter((contract) => contract.outletId === outlet.id);
	const existing = contracts.some((contract) => contract.productId === productId);
	const result = quoteSupply(game, outlet.id, productId, qty);
	const offer = 'quote' in result ? result.quote : undefined;
	const close = () => {
		controls.clear();
		setReview(undefined);
	};
	return (
		<section
			className={clsx(styles.inventory, styles.supplyPanel)}
			aria-labelledby='supplier-contracts'
		>
			<h3 id='supplier-contracts'>{text.heading}</h3>
			<p>{text.terms}</p>
			<details className={styles.financeDetails}>
				<summary>{text.tiers}</summary>
				<ul>
					{supplyTiers.map(({ minimum, discountPercent }) => (
						<li key={minimum}>
							{text.fromQuantity} {minimum} ·{' '}
							{new Intl.NumberFormat(locale, { style: 'percent' }).format(discountPercent / 100)}
						</li>
					))}
				</ul>
			</details>
			{game.status === 'active' && (
				<form
					className={styles.form}
					onSubmit={(event) => {
						event.preventDefault();
						if (!offer || existing || controls.busy) return;
						controls.clear();
						setReview({ kind: 'create', quote: offer });
					}}
				>
					<div className={styles.filters}>
						<label>
							{copy.restock.product}
							<select
								value={productId}
								onChange={(event) => {
									controls.clear();
									setProduct(event.currentTarget.value);
								}}
							>
								{products.map((product) => (
									<option
										key={product.id}
										value={product.id}
									>
										{product.name[lang]}
									</option>
								))}
							</select>
						</label>
						<label htmlFor='supply-quantity'>
							{text.quantity}
							<Input
								id='supply-quantity'
								placeholder='0'
								inputMode='numeric'
								maxLength={6}
								value={quantity}
								hasError={Boolean(quantity) && !offer}
								onChange={(event) => {
									controls.clear();
									setQuantity(event.currentTarget.value);
								}}
							/>
						</label>
					</div>
					{existing ? (
						<p role='status'>{text.existing}</p>
					) : quantity && !offer ? (
						<p role='status'>
							{text.invalidQuantity} {outlet.capacity}
						</p>
					) : null}
					<Button
						type='submit'
						text={text.review}
						disabled={controls.busy || existing || !offer}
					/>
				</form>
			)}
			<section
				className={styles.inventory}
				aria-labelledby='active-supplier-contracts'
			>
				<h3
					id='active-supplier-contracts'
					ref={activeHeading}
					tabIndex={-1}
				>
					{text.active}
				</h3>
				{contracts.length ? (
					<ul className={styles.financeHistory}>
						{contracts.map((contract) => (
							<li
								key={contract.contractId}
								className={styles.item}
							>
								<h4>{productName(contract.productId, lang)}</h4>
								<Terms
									quote={contract}
									dueDay={contract.nextDay}
									dueLabel={text.next}
									locale={locale}
									copy={copy}
								/>
								{game.status === 'active' && (
									<Button
										text={text.cancel}
										disabled={controls.busy}
										onClick={() => {
											controls.clear();
											setReview({ kind: 'cancel', contract });
										}}
									/>
								)}
							</li>
						))}
					</ul>
				) : (
					<p>{text.noContracts}</p>
				)}
			</section>
			<DeliveryHistory
				game={game}
				mode={mode}
				locale={locale}
				copy={copy}
				viewPurchase={viewPurchase}
			/>
			{review && (
				<Modal
					aria-label={review.kind === 'create' ? text.review : text.cancel}
					setIsModalOpened={close}
					withBackground
					closeOnBackdropClick={false}
					preventClose={controls.pending}
					classNameContent={styles.modal}
				>
					<div className={styles.form}>
						<h2>{review.kind === 'create' ? text.review : text.cancel}</h2>
						{review.kind === 'create' ? (
							<>
								<strong>{productName(review.quote.productId, lang)}</strong>
								<Terms
									quote={review.quote}
									dueDay={game.day + review.quote.intervalDays}
									dueLabel={text.first}
									locale={locale}
									copy={copy}
								/>
								<p>{text.noPrepayment}</p>
							</>
						) : (
							<p>
								{productName(review.contract.productId, lang)} · {text.cancelImpact}
							</p>
						)}
						{controls.feedback}
						<Button
							className={styles.primary}
							text={review.kind === 'create' ? text.create : text.confirmCancel}
							disabled={controls.busy}
							onClick={() => {
								if (review.kind === 'create') {
									controls.submit(
										{
											kind: 'supply-contract',
											productId: review.quote.productId,
											quantity: review.quote.quantity,
										},
										() => {
											setReview(undefined);
											setQuantity('');
											focusActive();
										}
									);
								} else {
									controls.submit(
										{ kind: 'cancel-supply', productId: review.contract.productId },
										() => {
											setReview(undefined);
											focusActive();
										}
									);
								}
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
		</section>
	);
}
