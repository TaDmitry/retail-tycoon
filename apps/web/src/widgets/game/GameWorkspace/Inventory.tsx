import { averageCostCents, catalog, categories, type Outlet } from '@retail-tycoon/game-core';
import { useState } from 'react';

import type en from '@/shared/messages/en';
import { Button, Input, Title } from '@/shared/ui';

import styles from './GameWorkspace.module.scss';
import { moneyFormatter } from './money';
import { type Controls, PriceEditor } from './Trade';

export function Inventory({
	outlet,
	controls,
	copy,
	locale,
}: {
	outlet: Outlet;
	controls: Controls;
	copy: typeof en.home.game;
	locale: string;
}) {
	const [search, setSearch] = useState('');
	const [category, setCategory] = useState('');
	const [availability, setAvailability] = useState('');
	const language = locale === 'ru' ? 'ru' : 'en';
	const query = search.trim().toLocaleLowerCase(language);
	const money = moneyFormatter(language);
	const positions = new Map(outlet.stock.map((row) => [row.productId, row]));
	const used = outlet.stock.reduce((sum, row) => sum + row.quantity, 0);
	const visible = catalog.flatMap((product) => {
		const row = positions.get(product.id);
		if (
			!row ||
			(category && product.category !== category) ||
			(availability === 'in' && !row.quantity) ||
			(availability === 'out' && row.quantity > 0) ||
			!product.name[language].toLocaleLowerCase(language).includes(query)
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
				<ul className={styles.items}>
					{visible.map(({ product, row }) => {
						const average = averageCostCents(row);
						return (
							<li
								key={product.id}
								className={styles.item}
							>
								<h3>{product.name[language]}</h3>
								<small>{categories[product.category][language]}</small>
								<dl>
									<dt>{copy.quantity}</dt>
									<dd>{row.quantity}</dd>
									<dt>{copy.purchase}</dt>
									<dd>{money(product.costCents)}</dd>
									<dt>{copy.market}</dt>
									<dd>{money(product.marketCents)}</dd>
									<dt>{copy.retail}</dt>
									<dd>{money(row.retailCents)}</dd>
									<dt>{copy.average}</dt>
									<dd>{average === null ? '–' : money(average)}</dd>
									<dt>{copy.value}</dt>
									<dd>{money(row.totalCostCents)}</dd>
								</dl>
								<PriceEditor
									controls={controls}
									copy={copy}
									product={product}
									row={row}
									locale={locale}
								/>
							</li>
						);
					})}
				</ul>
			)}
		</section>
	);
}
