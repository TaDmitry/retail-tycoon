import {
	availableBusiness,
	confirmedProfit,
	developmentQuote,
	type Game,
	outletRules,
} from '@retail-tycoon/game-core';
import { useEffect, useRef, useState } from 'react';

import type en from '@/shared/messages/en';
import { Button, Modal } from '@/shared/ui';

import { Figures } from './FinanceHistory';
import styles from './GameWorkspace.module.scss';
import { moneyFormatter } from './money';
import type { Controls } from './Trade';

export function Progression({
	game,
	copy,
	locale,
	controls,
}: {
	game: Game;
	copy: typeof en.home.game;
	locale: string;
	controls: Controls;
}) {
	const [confirming, setConfirming] = useState(false);
	const completion = useRef<HTMLParagraphElement>(null);
	const focusCompletion = useRef(false);
	useEffect(() => {
		if (!confirming && focusCompletion.current) {
			completion.current?.focus();
			focusCompletion.current = false;
		}
	}, [confirming]);
	const money = moneyFormatter(locale);
	const stages = ['kiosk', 'store', 'chain'] as const;
	const stageIndex = stages.indexOf(game.stage);
	const kind = game.stage === 'kiosk' ? 'upgrade' : 'open';
	const quote = developmentQuote(game, kind, kind === 'upgrade' ? game.outlets[0].id : 2);
	const next = outletRules.store;
	const previous = outletRules.kiosk;
	const change = (from: string | number, to: string | number) =>
		kind === 'upgrade' ? String(from) + ' → ' + String(to) : String(to);
	const title = kind === 'upgrade' ? copy.reviewUpgrade : copy.reviewOpen;
	const close = () => {
		setConfirming(false);
		controls.clear();
	};
	const effects = [
		[copy.progressionCost, money(quote.costCents)],
		[copy.projectedReserve, money(quote.reservedCents)],
		[copy.progressionCapacity, change(previous.capacity, next.capacity)],
		[copy.progressionRange, change(previous.products.length, next.products.length)],
		[
			copy.progressionTraffic,
			change(
				String(previous.traffic) + ' ± ' + String(previous.variation),
				String(next.traffic) + ' ± ' + String(next.variation)
			),
		],
		[
			copy.finance.nextRent,
			quote.nextRentDay === null
				? copy.finance.noPayment
				: money(next.rent) + ' · ' + copy.day + ' ' + String(quote.nextRentDay),
		],
	] satisfies [string, string | number][];
	return (
		<section
			className={styles.inventory}
			aria-labelledby='progression-heading'
		>
			<h2 id='progression-heading'>{copy.progression}</h2>
			<ol
				className={styles.stageRail}
				aria-label={copy.world.stagePath}
			>
				{stages.map((stage, index) => (
					<li
						key={stage}
						aria-current={index === stageIndex ? 'step' : undefined}
						data-reached={index <= stageIndex}
					>
						<span aria-hidden='true'>{String(index + 1).padStart(2, '0')}</span>
						<strong>{copy[stage]}</strong>
					</li>
				))}
			</ol>
			<p>
				{copy.stage} · <strong>{copy[game.stage]}</strong>
			</p>
			{game.stage === 'chain' ? (
				<p
					tabIndex={-1}
					ref={completion}
				>
					{copy.progressionComplete}
				</p>
			) : (
				<>
					<p>
						{copy.nextStage} · <strong>{kind === 'upgrade' ? copy.store : copy.chain}</strong>
					</p>
					<Figures
						items={[
							[copy.finance.available, money(availableBusiness(game))],
							...(kind === 'upgrade'
								? ([
										[copy.requiredProfit, money(quote.profitCents)],
										[copy.earnedProfit, money(confirmedProfit(game))],
									] as [string, string][])
								: []),
							...effects,
						]}
					/>
					{quote.error && <p id='progression-reason'>{copy[quote.error]}</p>}
					<Button
						text={title}
						disabled={Boolean(quote.error) || controls.busy}
						aria-describedby={quote.error ? 'progression-reason' : undefined}
						onClick={() => {
							controls.clear();
							setConfirming(true);
						}}
					/>
				</>
			)}
			{confirming && (
				<Modal
					aria-label={title}
					setIsModalOpened={close}
					withBackground
					closeOnBackdropClick={false}
					preventClose={controls.pending}
					classNameContent={styles.modal}
				>
					<div className={styles.form}>
						<h2>{title}</h2>
						<Figures items={effects} />
						{controls.feedback}
						<Button
							className={styles.primary}
							text={copy.confirmDevelopment}
							disabled={Boolean(quote.error) || controls.busy}
							onClick={() => {
								controls.submit({ kind }, () => {
									focusCompletion.current = kind === 'open';
									setConfirming(false);
								});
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
