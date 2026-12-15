import { catalog, type Game } from '@retail-tycoon/game-core';

import type en from '@/shared/messages/en';

import styles from './GameWorkspace.module.scss';
import scene from './Kiosk.module.scss';
import { moneyFormatter } from './money';
interface Props {
	game: Game;
	copy: typeof en.home.game;
	locale: string;
}
export function Kiosk({ game, copy, locale }: Props) {
	const latest = game.reports.at(-1);
	const stock = game.outlet.stock;
	const lang = locale === 'ru' ? 'ru' : 'en';
	const money = moneyFormatter(locale);
	return (
		<section
			className={scene.overview}
			aria-label={copy.overview}
		>
			<div className={scene.street}>
				<div className={scene.shop}>
					<div className={scene.awning} />
					<div className={scene.shelves}>
						{stock.map((row, index) => (
							<span
								key={row.productId}
								className={scene.slot}
								data-stocked={row.quantity > 0}
								title={(catalog[index]?.name[lang] ?? '') + ' · ' + String(row.quantity)}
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
					{Array.from({ length: Math.min(6, latest?.buyers ?? 0) }, (_, i) => (
						<i key={i} />
					))}
				</div>
			</div>
			<div className={scene.summary}>
				<strong>
					{copy.unitCount} · {stock.reduce((sum, row) => sum + row.quantity, 0)} /{' '}
					{game.outlet.capacity}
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
	const report = game.reports.at(selected ? selected - 1 : -1);
	if (!report) return <p>{copy.noDays}</p>;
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
			</dl>
			{report.rent?.status === 'unpaid' && (
				<p role='status'>
					{copy.bankrupt} {copy.finance.balanceAtPayment} {money(report.rent.balanceCents)}.
				</p>
			)}
		</section>
	);
}
