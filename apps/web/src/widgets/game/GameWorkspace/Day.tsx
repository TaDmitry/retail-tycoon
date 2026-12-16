import { catalog, type Game, type Report, type TradingOutlet } from '@retail-tycoon/game-core';
import { useState } from 'react';

import type en from '@/shared/messages/en';

import { Figures } from './FinanceHistory';
import styles from './GameWorkspace.module.scss';
import scene from './Kiosk.module.scss';
import { moneyFormatter } from './money';
interface Props {
	game: Game;
	copy: typeof en.home.game;
	locale: string;
}
export function Kiosk({ game, outlet, copy, locale }: Props & { outlet: TradingOutlet }) {
	const report = game.reports.at(-1);
	const latest =
		report?.outlets?.find((item) => item.outletId === outlet.id) ??
		(!report?.outlets && outlet.id === 1 ? report : undefined);
	const stock = outlet.stock;
	const lang = locale === 'ru' ? 'ru' : 'en';
	const money = moneyFormatter(locale);
	return (
		<section
			className={scene.overview}
			aria-label={copy.overview}
		>
			<div className={scene.street}>
				<div
					className={scene.shop}
					data-store={outlet.type === 'store'}
				>
					<div className={scene.awning} />
					<div className={scene.shelves}>
						{stock.map((row) => (
							<span
								key={row.productId}
								className={scene.slot}
								data-stocked={row.quantity > 0}
								title={
									(catalog.find((item) => item.id === row.productId)?.name[lang] ?? '') +
									' · ' +
									String(row.quantity)
								}
							>
								<i />
							</span>
						))}
					</div>
					<div className={scene.counter}>
						{copy.shelves} · {stock.filter((row) => row.quantity > 0).length} / {stock.length}
					</div>
				</div>
				<div
					className={scene.queue}
					aria-hidden='true'
				>
					{Array.from(
						{ length: Math.min(outlet.type === 'store' ? 9 : 6, latest?.buyers ?? 0) },
						(_, i) => (
							<i key={i} />
						)
					)}
				</div>
			</div>
			<div className={scene.summary}>
				<strong>
					{copy.unitCount} · {stock.reduce((sum, row) => sum + row.quantity, 0)} / {outlet.capacity}
				</strong>
				{latest ? (
					<>
						<h2>
							{copy.lastDay} · {latest.day}
						</h2>
						<span>
							{copy.buyers} · {latest.buyers} / {latest.visitors}
						</span>
						<span>
							{copy.sold} · {latest.sold}
						</span>
						<strong>
							{copy.grossCents} · {money(latest.grossCents)}
						</strong>
					</>
				) : (
					<p>{copy.first}</p>
				)}
			</div>
		</section>
	);
}
export function Journal({
	game,
	copy,
	locale,
	selected,
	select,
}: Props & { selected: number | undefined; select: (day: number) => void }) {
	const [scope, setScope] = useState(0);
	const summary = game.reports.at(selected ? selected - 1 : -1);
	if (!summary) return <p>{copy.noDays}</p>;
	const outletReport = summary.outlets?.find((item) => item.outletId === scope);
	const report: Report = outletReport ?? summary;
	const automation = report.automation;
	const text = copy.restock;
	const money = moneyFormatter(locale);
	return (
		<section
			aria-label={copy.journal}
			className={styles.inventory}
		>
			<div className={styles.filters}>
				<label>
					{copy.journal}
					<select
						value={report.day}
						onChange={(event) => {
							select(Number(event.target.value));
						}}
					>
						{game.reports
							.slice()
							.reverse()
							.map((item) => (
								<option
									key={item.day}
									value={item.day}
								>
									{copy.day} {item.day}
								</option>
							))}
					</select>
				</label>
				<h2>
					{copy.report} {report.day}
				</h2>
				{summary.outlets ? (
					<label>
						{copy.reportScope}
						<select
							value={outletReport?.outletId ?? 0}
							onChange={(event) => {
								setScope(Number(event.currentTarget.value));
							}}
						>
							<option value={0}>{copy.networkReport}</option>
							{summary.outlets.map((row) => (
								<option
									key={row.outletId}
									value={row.outletId}
								>
									{copy[row.outletType]} {row.outletId}
								</option>
							))}
						</select>
					</label>
				) : (
					<p>
						{copy.outletReport} · {copy.kiosk} 1
					</p>
				)}
			</div>
			<dl className={styles.metrics}>
				{(['revenueCents', 'costCents', 'grossCents', 'cashCents'] as const).map((key) => (
					<div key={key}>
						<dt>{key === 'cashCents' ? copy.finance.dayCash : copy[key]}</dt>
						<dd>{money(report[key])}</dd>
					</div>
				))}
				<div>
					<dt>{copy.finance.operating}</dt>
					<dd>{money(report.operatingCents ?? 0)}</dd>
				</div>
				<div>
					<dt>{copy.finance.net}</dt>
					<dd>{money(report.netCents ?? report.grossCents)}</dd>
				</div>
				{report.rent && (
					<div>
						<dt>{report.rent.status === 'paid' ? copy.finance.rent : copy.finance.unpaid}</dt>
						<dd>{money(report.rent.amountCents)}</dd>
					</div>
				)}
				{(
					['visitors', 'buyers', 'purchases', 'sold', 'demand', 'unmet', 'endingUnits'] as const
				).map((key) => (
					<div key={key}>
						<dt>{key === 'purchases' ? copy.purchasesCount : copy[key]}</dt>
						<dd>{report[key]}</dd>
					</div>
				))}
				{summary.outlets && (
					<div>
						<dt>{copy.finance.average}</dt>
						<dd>
							{report.purchases
								? money(
										(BigInt(report.revenueCents) + BigInt(report.purchases) / 2n) /
											BigInt(report.purchases)
									)
								: copy.finance.noValue}
						</dd>
					</div>
				)}
			</dl>
			{automation && (
				<>
					<h3>{text.summary}</h3>
					<Figures
						items={[
							[text.checked, automation.checked],
							[text.purchased, automation.purchased],
							[text.skipped, automation.skipped],
							[text.total, money(automation.totalCents)],
						]}
					/>
					<ul>
						{automation.items.map(([outletId, productId, quantity, reason]) => (
							<li key={String(outletId) + ':' + productId}>
								{copy.outlet} {outletId} ·{' '}
								{catalog.find((item) => item.id === productId)?.name[locale === 'ru' ? 'ru' : 'en']}{' '}
								× {quantity} · {text.reasons[reason]}
							</li>
						))}
					</ul>
				</>
			)}
			{!outletReport && summary.outlets?.some((item) => item.rent?.status === 'unpaid') && (
				<p role='status'>{copy.bankrupt}</p>
			)}
			{outletReport && (
				<details className={styles.financeDetails}>
					<summary>{copy.endingUnits}</summary>
					<ul>
						{outletReport.endingStock.map(([id, quantity, cost]) => (
							<li key={id}>
								{catalog.find((item) => item.id === id)?.name[locale === 'ru' ? 'ru' : 'en']} ·{' '}
								{quantity} · {money(cost)}
							</li>
						))}
					</ul>
				</details>
			)}
			{report.rent?.status === 'unpaid' && (
				<p role='status'>
					{copy.bankrupt} {copy.finance.balanceAtPayment} {money(report.rent.balanceCents)}.
				</p>
			)}
		</section>
	);
}
