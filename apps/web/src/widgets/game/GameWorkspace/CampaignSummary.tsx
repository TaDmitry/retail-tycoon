import { type CampaignOutcome, defaultFilter, type Game, version } from '@retail-tycoon/game-core';
import { useEffect, useState } from 'react';

import { readFinance } from '@/features/game/session';
import type en from '@/shared/messages/en';
import { Button } from '@/shared/ui';

import { Figures } from './FinanceHistory';
import styles from './GameWorkspace.module.scss';
import { moneyFormatter } from './money';

type Copy = typeof en.home.game;
type Mode = 'guest' | 'account';

function CampaignValues({
	game,
	outcome,
	mode,
	copy,
	locale,
}: {
	game: Game;
	outcome: CampaignOutcome;
	mode: Mode;
	copy: Copy;
	locale: string;
}) {
	const [check, setCheck] = useState<{
		version: string;
		count: number | null;
		limited?: boolean;
		mismatch?: boolean;
	}>();
	const [attempt, retry] = useState(0);
	const currentVersion = version(game);
	const day = outcome.day;
	useEffect(() => {
		const abort = new AbortController();
		readFinance(mode, game, { ...defaultFilter, to: day }, abort.signal).then(
			(view) => {
				if (!abort.signal.aborted) {
					const verified = view.audit.status === 'balanced' || view.audit.status === 'limited';
					setCheck({
						version: currentVersion,
						count: verified ? view.count : null,
						limited: view.audit.status === 'limited',
						mismatch: view.audit.status === 'mismatch',
					});
				}
			},
			() => {
				if (!abort.signal.aborted) setCheck({ version: currentVersion, count: null });
			}
		);
		return () => {
			abort.abort();
		};
	}, [mode, game, day, currentVersion, attempt]);
	const text = copy.ending;
	const confirmed = check?.version === currentVersion ? check : undefined;
	const money = moneyFormatter(locale);
	if (!confirmed) return <p role='status'>{copy.finance.loading}</p>;
	if (confirmed.count === null)
		return (
			<>
				<p role='alert'>{confirmed.mismatch ? copy.inconsistent : copy.finance.unavailable}</p>
				<div className={styles.filters}>
					<Button
						text={copy.finance.retry}
						onClick={() => {
							setCheck(undefined);
							retry((value) => value + 1);
						}}
					/>
				</div>
			</>
		);
	return (
		<>
			<strong>{text[outcome.result]}</strong>
			<p>
				{text.recorded} {day}. {text.frozen}
			</p>
			<Figures
				items={[
					[copy.stage, copy[outcome.stage]],
					[copy.finance.business, money(outcome.businessCents)],
					[copy.finance.inventory, money(outcome.inventoryCents)],
					[copy.finance.capital, money(outcome.capitalCents)],
					[copy.finance.net, money(outcome.profitCents)],
					[copy.finance.personal, money(outcome.personalCents)],
					[text.operations, confirmed.count],
				]}
			/>
			{confirmed.limited && <p>{copy.finance.limited}</p>}
		</>
	);
}

export function CampaignSummary({
	game,
	mode,
	copy,
	locale,
	disabled,
	continueGame,
}: {
	game: Game;
	mode: Mode;
	copy: Copy;
	locale: string;
	disabled: boolean;
	continueGame: () => void;
}) {
	const [open, setOpen] = useState(false);
	if (game.status === 'active' && !game.freePlay) return null;
	const text = copy.ending;
	const outcome = game.campaign;
	const values = outcome ? (
		<CampaignValues
			game={game}
			outcome={outcome}
			mode={mode}
			copy={copy}
			locale={locale}
		/>
	) : (
		<p>{text.legacy}</p>
	);
	return (
		<section
			className={styles.bulk}
			aria-labelledby='campaign-heading'
		>
			<h2 id='campaign-heading'>{text.outcome}</h2>
			{game.freePlay ? (
				<details
					className={styles.financeDetails}
					onToggle={(event) => {
						setOpen(event.currentTarget.open);
					}}
				>
					<summary>{text.archive}</summary>
					{open && values}
				</details>
			) : (
				values
			)}
			{game.status === 'complete' && !game.freePlay && (
				<div className={styles.filters}>
					<Button
						text={text.continue}
						className={styles.primary}
						disabled={disabled}
						onClick={continueGame}
					/>
				</div>
			)}
		</section>
	);
}
