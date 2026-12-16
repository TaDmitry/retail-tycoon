import {
	averageCostCents,
	catalog,
	categories,
	type Game,
	marketBand,
	marketReferenceCents,
	MAX_PRICE_CENTS,
	type Outlet,
} from '@retail-tycoon/game-core';
import clsx from 'clsx';
import { useId, useState } from 'react';

import type en from '@/shared/messages/en';
import { Button, Input, Title } from '@/shared/ui';

import { Figures, TableFrame } from './FinanceHistory';
import styles from './GameWorkspace.module.scss';
import { moneyFormatter } from './money';
import { type Controls, PriceEditor } from './Trade';

export function Inventory({
	game,
	outlet,
	controls,
	copy,
	locale,
}: {
	game: Game;
	outlet: Outlet;
	controls: Controls;
	copy: typeof en.home.game;
	locale: string;
}) {
	const productNamePrefix = useId();
	const [search, setSearch] = useState('');
	const [category, setCategory] = useState('');
	const [availability, setAvailability] = useState('');
	const language = locale === 'ru' ? 'ru' : 'en';
	const query = search.trim().toLocaleLowerCase(language);
	const money = moneyFormatter(language);
	const band = marketBand(game, outlet.type);
	const percent = new Intl.NumberFormat(locale, { style: 'percent' });
	const positions = new Map(outlet.stock.map((row) => [row.productId, row]));
	const used = outlet.stock.reduce((sum, row) => sum + row.quantity, 0);
	const visible = catalog.flatMap((product) => {
		const row = positions.get(product.id);
		if (
			!row ||
			(category && product.category !== category) ||
			(availability === 'in' && !row.quantity) ||
			(availability === 'out' && row.quantity > 0) ||
			(!product.name[language].toLocaleLowerCase(language).includes(query) &&
				!product.id.includes(query))
		)
			return [];
		return [{ product, row }];
	});
	return (
		<section
			aria-labelledby='inventory-heading'
			className={styles.inventory}
		>
			<Title
				id='inventory-heading'
				tabIndex={-1}
				tag='h2'
				align='Left'
			>
				{copy.inventory}
			</Title>
			<p>
				{copy.outlet} · {outlet.type === 'kiosk' ? copy.rented : copy.store} · {copy.used} {used} /{' '}
				{outlet.capacity}
			</p>
			<p>{copy.world.stockHelp}</p>
			{band && (
				<section
					className={styles.featurePaper}
					aria-labelledby='market-band-title'
				>
					<h3 id='market-band-title'>{copy.marketCycle.heading}</h3>
					<Figures
						rows
						items={[
							[copy.marketCycle.current, copy.marketCycle[band.kind]],
							[copy.marketCycle.factor, percent.format(band.multiplierBps / 10_000)],
							[
								copy.marketCycle.next,
								band.nextDay === null ? copy.finance.noValue : [copy.day, band.nextDay].join(' '),
							],
						]}
					/>
					<p>{copy.marketCycle.instruction}</p>
				</section>
			)}
			{used === 0 && <p>{copy.empty}</p>}
			<div className={styles.filters}>
				<label>
					{copy.search}
					<Input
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
						{Object.entries(categories).map(([id, labels]) => (
							<option
								key={id}
								value={id}
							>
								{labels[language]}
							</option>
						))}
					</select>
				</label>
				<label>
					{copy.availability}
					<select
						value={availability}
						onChange={(event) => {
							setAvailability(event.currentTarget.value);
						}}
					>
						<option value=''>{copy.all}</option>
						<option value='in'>{copy.inStock}</option>
						<option value='out'>{copy.outOfStock}</option>
					</select>
				</label>
				<Button
					text={copy.reset}
					onClick={() => {
						setSearch('');
						setCategory('');
						setAvailability('');
					}}
				/>
			</div>
			{visible.length === 0 ? (
				<p role='status'>{copy.noResults}</p>
			) : (
				<TableFrame help={copy.world}>
					<table
						className={clsx(styles.dataTable, styles.stockTable)}
						aria-label={copy.inventory}
					>
						<thead>
							<tr>
								<th scope='col'>{copy.restock.product}</th>
								<th scope='col'>{copy.quantity}</th>
								<th scope='col'>{copy.retail}</th>
							</tr>
						</thead>
						<tbody>
							{visible.map(({ product, row }) => {
								const average = averageCostCents(row);
								const productNameId = productNamePrefix + '-' + product.id;
								const referenceCents = marketReferenceCents(game, outlet.type, product);
								const suggestedCents = band
									? Math.min(MAX_PRICE_CENTS, referenceCents + Math.round(product.costCents / 2))
									: undefined;
								return (
									<tr key={product.id}>
										<th
											scope='row'
											aria-labelledby={productNameId}
										>
											<span
												className={styles.productName}
												id={productNameId}
											>
												{product.name[language]}
											</span>
											<small className={styles.tableObservation}>
												{categories[product.category][language]}
											</small>
											<PriceEditor
												controls={controls}
												copy={copy}
												product={product}
												row={row}
												referenceCents={referenceCents}
												suggestedCents={suggestedCents}
												locale={locale}
											/>
											<details className={clsx(styles.financeDetails, styles.tableExpansion)}>
												<summary>{copy.world.stockDetails}</summary>
												<Figures
													items={[
														[copy.purchase, money(product.costCents)],
														[
															band ? copy.marketCycle.reference : copy.market,
															money(referenceCents),
														],
														[copy.average, average === null ? '–' : money(average)],
														[copy.value, money(row.totalCostCents)],
													]}
												/>
											</details>
										</th>
										<td className={styles.tableNumber}>{row.quantity}</td>
										<td className={styles.tableNumber}>
											{money(row.retailCents)}
											{band && (
												<small className={styles.tableObservation}>
													{copy.marketCycle.reference} · {money(referenceCents)}
												</small>
											)}
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</TableFrame>
			)}
		</section>
	);
}
