import { catalog, type Operation, operationNames, sourceByType } from '@retail-tycoon/game-core';
import type { ReactNode } from 'react';

import type en from '@/shared/messages/en';
import { Button } from '@/shared/ui';

import styles from './GameWorkspace.module.scss';
import type { moneyFormatter } from './money';

export function FinanceHistory({
	rows,
	copy,
	language,
	money,
	related,
}: {
	rows: Operation[];
	copy: typeof en.home.game.finance;
	language: 'en' | 'ru';
	money: ReturnType<typeof moneyFormatter>;
	related: (id: string) => void;
}) {
	return (
		<ul className={styles.financeHistory}>
			{rows.map((row) => {
				const name = catalog.find((item) => row.productId === item.id)?.name[language];
				const title = operationNames[row.type][language];
				const cash = BigInt(row.inflow ?? 0) - BigInt(row.outflow ?? 0);
				const outlet =
					row.outletId === null ? copy.businessOnly : copy.outlet + ' ' + String(row.outletId);
				const figures: [string, string | number][] = [
					[copy.operationId, row.id],
					[copy.orderNumber, row.order],
					[copy.source, copy[sourceByType[row.type]]],
					[copy.outlet, outlet],
					[copy.cashDelta, money(cash)],
				];
				if (row.quantity !== undefined) figures.push([copy.quantity, row.quantity]);
				if (row.unitCents !== undefined) figures.push([copy.unitPrice, money(row.unitCents)]);
				if (row.previousCents !== undefined)
					figures.push([copy.oldPrice, money(row.previousCents)]);
				if (row.inventoryQuantity !== undefined)
					figures.push([copy.stockDelta, row.inventoryQuantity]);
				if (row.inventoryCents !== undefined)
					figures.push([copy.inventoryDelta, money(row.inventoryCents)]);
				if (row.type === 'sale')
					figures.push([
						copy.gross,
						money(BigInt(row.revenue ?? 0) - BigInt(row.costOfGoods ?? 0)),
					]);
				if (row.type === 'rent') figures.push([copy.operating, money(row.operating ?? 0)]);
				if (row.expansion) figures.push([copy.expansion, money(row.expansion)]);
				if (row.requiredCents !== undefined)
					figures.push([copy.required, money(row.requiredCents)]);
				if (row.balanceCents !== undefined)
					figures.push([copy.balanceAtPayment, money(row.balanceCents)]);
				if (row.type === 'advance') figures.push([copy.purchases, row.purchases ?? 0]);
				return (
					<li key={row.id}>
						<details className={styles.financeDetails}>
							<summary>
								{copy.day} {row.day} · {title}
								{name ? ' · ' + name : ''}
								{cash ? ' · ' + money(cash) : ''}
							</summary>
							{row.type === 'unpaid' && <p>{copy.unpaidReason}</p>}
							<Figures items={figures} />
							{['advance', 'sale', 'buy', 'rent', 'unpaid'].includes(row.type) && (
								<Button
									text={copy.related}
									onClick={() => {
										related(row.commandId);
									}}
								/>
							)}
						</details>
					</li>
				);
			})}
		</ul>
	);
}
export function Figures({ items }: { items: [string, ReactNode][] }) {
	return (
		<dl className={styles.financeFigures}>
			{items.map(([label, value]) => (
				<div key={label}>
					<dt>{label}</dt>
					<dd>{value}</dd>
				</div>
			))}
		</dl>
	);
}
