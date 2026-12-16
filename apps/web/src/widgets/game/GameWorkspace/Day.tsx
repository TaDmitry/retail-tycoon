import {
	catalog,
	environmentEconomyVersion,
	type Game,
	type Report,
	type TradingOutlet,
} from '@retail-tycoon/game-core';
import clsx from 'clsx';
import { type ReactNode, useState } from 'react';

import { StoreScene } from '@/features/game/scene';
import type en from '@/shared/messages/en';
import { Button, Input, Progress } from '@/shared/ui';

import { DailyEnvironment } from './Events';
import { Figures } from './FinanceHistory';
import styles from './GameWorkspace.module.scss';
import scene from './Kiosk.module.scss';
import { moneyFormatter } from './money';
interface Props {
	game: Game;
	copy: typeof en.home.game;
	locale: string;
}
function outletReport(latest: Report | undefined, outletId: number) {
	return (
		latest?.outlets?.find((item) => item.outletId === outletId) ??
		(!latest?.outlets && outletId === 1 ? latest : undefined)
	);
}

export function Kiosk({
	game,
	outlet,
	copy,
	locale,
	guide,
	openReport,
	openEvents,
}: Props & {
	outlet: TradingOutlet;
	guide?: ReactNode;
	openReport: (day: number) => void;
	openEvents: () => void;
}) {
	const report = game.reports.at(-1);
	const latest = outletReport(report, outlet.id);
	const stock = outlet.stock;
	const units = stock.reduce((sum, row) => sum + row.quantity, 0);
	const inStock = stock.filter((row) => row.quantity > 0).length;
	const money = moneyFormatter(locale);
	const news = latest?.environment?.find((row) => row.outletId === outlet.id)?.event;
	const shops = game.outlets.map((item) => {
		const last = outletReport(report, item.id);
		return {
			id: item.id,
			stocked: item.stock.filter(({ quantity }) => quantity > 0).length,
			customers: last?.buyers ?? 0,
			delivery: Boolean(last?.supplierSpendCents),
			outage: last?.environment?.some((row) => row.outletId === item.id && row.event === 'outage'),
		};
	});
	return (
		<section
			className={scene.overview}
			aria-label={copy.overview}
		>
			<figure className={scene.street}>
				<div className={scene.streetHead}>
					<span>{copy.world.scene}</span>
					<strong>{copy[game.stage]}</strong>
				</div>
				<StoreScene
					stage={game.stage}
					shops={shops}
					selected={outlet.id}
				/>
				<figcaption>
					{copy.world.active} · {copy[outlet.type]} {outlet.id}
				</figcaption>
			</figure>
			<div className={scene.summary}>
				<span className={scene.outletLabel}>
					{copy[outlet.type]} {outlet.id} ·{' '}
					{outlet.type === 'kiosk' ? copy[outlet.tenure] : copy.rentedStore}
				</span>
				<h2>{latest ? copy.lastDay + ' · ' + String(latest.day) : copy.shop.floor}</h2>
				<label className={scene.capacity}>
					{copy.unitCount} · {units} / {outlet.capacity}
					<Progress
						value={units}
						max={outlet.capacity}
					/>
				</label>
				<p>
					{copy.shelves} · {inStock} / {stock.length}
				</p>
				{latest ? (
					<>
						<dl className={scene.results}>
							<div>
								<dt>{copy.buyers}</dt>
								<dd>
									{latest.buyers} / {latest.visitors}
								</dd>
							</div>
							<div>
								<dt>{copy.sold}</dt>
								<dd>{latest.sold}</dd>
							</div>
							<div>
								<dt>{copy.grossCents}</dt>
								<dd>{money(latest.grossCents)}</dd>
							</div>
						</dl>
						<div className={scene.sceneActions}>
							<Button
								text={copy.ending.openReport}
								onClick={() => {
									openReport(latest.day);
								}}
							/>
							{news && (
								<Button
									text={copy.events.name[news]}
									onClick={openEvents}
								/>
							)}
						</div>
					</>
				) : (
					<p>{units ? copy.shop.ready : copy.shop.empty}</p>
				)}
				{guide}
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
	openEvents,
}: Props & {
	selected: number | undefined;
	select: (day: number) => void;
	openEvents: () => void;
}) {
	const [scope, setScope] = useState(0);
	const [jump, setJump] = useState('');
	const latest = game.reports.at(-1);
	const summary = game.reports.at(selected ? selected - 1 : -1) ?? latest;
	if (!summary || !latest) return <p>{copy.noDays}</p>;
	const recent = game.freePlay
		? game.reports.slice(
				Math.max(0, (selected ?? latest.day) - 25),
				Math.min(game.reports.length, (selected ?? latest.day) + 24)
			)
		: game.reports;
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
						{recent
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
				<h2
					id='day-report-title'
					tabIndex={-1}
				>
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
			{game.freePlay && (
				<form
					className={styles.filters}
					onSubmit={(event) => {
						event.preventDefault();
						const day = Number(jump);
						if (Number.isSafeInteger(day) && day >= 1 && day <= latest.day) select(day);
					}}
				>
					<label>
						{copy.ending.jump}
						<Input
							value={jump}
							type='number'
							min={1}
							max={latest.day}
							required
							onChange={(event) => {
								setJump(event.currentTarget.value);
							}}
						/>
					</label>
					<Button
						type='submit'
						text={copy.ending.openReport}
					/>
				</form>
			)}
			<div
				className={styles.reportSignal}
				aria-label={copy.sold + ' / ' + copy.demand}
				key={report.day}
			>
				<label>
					{copy.sold} · {report.sold} / {report.demand}
					<Progress
						value={report.sold}
						max={Math.max(1, report.demand)}
					/>
				</label>
				<p>{copy.world.historyHint}</p>
			</div>
			<dl className={clsx(styles.metrics, styles.reportMetrics)}>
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
				{report.supplierSpendCents !== undefined && (
					<div>
						<dt>{copy.supply.spent}</dt>
						<dd>{money(report.supplierSpendCents)}</dd>
					</div>
				)}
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
			{game.economyVersion === environmentEconomyVersion && (
				<DailyEnvironment
					report={report}
					copy={copy}
					locale={locale}
					openEvents={openEvents}
				/>
			)}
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
