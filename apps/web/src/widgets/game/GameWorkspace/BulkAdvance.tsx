import type { Game } from '@retail-tycoon/game-core';
import { useEffect, useRef, useState } from 'react';

import {
	BulkFailure,
	type BulkLength,
	type BulkPlan,
	createBulk,
	discardBulk,
	readBulk,
	runBulk,
} from '@/features/game/bulk';
import type en from '@/shared/messages/en';
import { Button, Modal, Progress } from '@/shared/ui';

import { Figures } from './FinanceHistory';
import styles from './GameWorkspace.module.scss';
import { moneyFormatter } from './money';

type Mode = 'guest' | 'account';
type StorageIssue = NonNullable<BulkPlan['error']>;

function storageIssue(error: unknown): StorageIssue {
	if (error instanceof BulkFailure) return error.code;
	return error instanceof DOMException && error.name === 'QuotaExceededError' ? 'quota' : 'blocked';
}

function restore(mode: Mode, gameId: string): { plan: BulkPlan | null; issue?: StorageIssue } {
	try {
		const plan = readBulk(mode, gameId);
		return { plan: plan?.phase === 'running' ? { ...plan, phase: 'paused' } : plan };
	} catch (error) {
		return { plan: null, issue: storageIssue(error) };
	}
}

export function BulkAdvance({
	mode,
	game,
	copy,
	locale,
	disabled,
	begin,
	finish,
	viewDays,
}: {
	mode: Mode;
	game: Game;
	copy: typeof en.home.game;
	locale: string;
	disabled: boolean;
	begin: (recovery: boolean) => boolean;
	finish: (signal: AbortSignal, refresh: boolean) => Promise<void>;
	viewDays: (day: number) => void;
}) {
	const [saved, setSaved] = useState(() => restore(mode, game.id));
	const [reviewing, setReviewing] = useState(false);
	const [requested, setRequested] = useState<BulkLength>(7);
	const run = useRef<AbortController | null>(null);
	useEffect(() => () => run.current?.abort(), []);
	const text = copy.bulk;
	const plan = saved.plan;
	const receipts = plan?.receipts ?? [];
	const last = receipts.at(-1)?.day;
	const running = plan?.phase === 'running';
	const paused = plan?.phase === 'paused';
	const enabled = game.status === 'active' && !disabled;
	const resumable = paused && !disabled;
	const money = moneyFormatter(locale);
	const totals = receipts.reduce(
		(sum, { operations, revenueCents, profitCents, cashCents }) => ({
			operations: sum.operations + operations,
			revenue: sum.revenue + BigInt(revenueCents),
			profit: sum.profit + BigInt(profitCents),
			cash: sum.cash + BigInt(cashCents),
		}),
		{ operations: 0, revenue: 0n, profit: 0n, cash: 0n }
	);

	function start(previous?: BulkPlan) {
		if (run.current || (previous ? !resumable : !enabled) || !begin(Boolean(previous))) return;
		let initial: BulkPlan;
		const controller = new AbortController();
		try {
			initial = previous ?? createBulk(mode, game, requested);
		} catch (error) {
			setSaved({ plan, issue: storageIssue(error) });
			finish(controller.signal, false).catch(() => undefined);
			return;
		}
		run.current = controller;
		setReviewing(false);
		setSaved({ plan: { ...initial, phase: 'running' } });
		runBulk(
			initial,
			(next) => {
				if (!controller.signal.aborted) setSaved({ plan: next });
			},
			controller.signal
		)
			.then((result) => {
				if (!controller.signal.aborted) setSaved({ plan: result });
			})
			.catch(() => {
				if (controller.signal.aborted) return;
				const restored = restore(mode, game.id).plan;
				setSaved({ plan: { ...(restored ?? initial), phase: 'paused', error: 'network' } });
			})
			.finally(() => finish(controller.signal, true))
			.finally(() => {
				run.current = null;
			})
			.catch(() => undefined);
	}

	if (!plan && game.status !== 'active') return null;
	const hasPlan = Boolean(plan ?? saved.issue);
	const lastStatus = receipts.at(-1)?.status;
	const outcome = !plan
		? undefined
		: lastStatus === 'complete'
			? text.campaign
			: lastStatus === 'bankrupt'
				? text.bankrupt
				: text[plan.phase];

	return (
		<section
			className={hasPlan ? styles.bulk : styles.bulkIdle}
			aria-label={text.heading}
		>
			<div className={styles.bulkHeader}>
				{hasPlan && <h2>{text.heading}</h2>}
				{game.status === 'active' && (
					<Button
						text={text.open}
						aria-disabled={!enabled || paused}
						onClick={() => {
							if (enabled && !paused) setReviewing(true);
						}}
					/>
				)}
			</div>
			{saved.issue && <p role='alert'>{copy[saved.issue]}</p>}
			{plan && (
				<>
					<label className={styles.bulkProgress}>
						{text.completed} · {receipts.length} / {plan.requested}
						<Progress
							value={receipts.length}
							max={plan.requested}
						/>
					</label>
					<strong role='status'>{outcome}</strong>
					{plan.error &&
						!(plan.error === 'finished' && lastStatus === 'complete') &&
						!(plan.error === 'bankrupt' && lastStatus === 'bankrupt') && (
							<p role='alert'>{copy[plan.error]}</p>
						)}
					{last !== undefined && (
						<Figures
							items={[
								[text.last, last],
								[text.operations, totals.operations],
								[text.revenue, money(totals.revenue)],
								[text.profit, money(totals.profit)],
								[text.cash, money(totals.cash)],
							]}
						/>
					)}
					{!running && (
						<div className={styles.filters}>
							{paused && (
								<Button
									className={styles.primary}
									text={text.resume}
									disabled={!resumable}
									onClick={() => {
										start(plan);
									}}
								/>
							)}
							{last !== undefined && (
								<Button
									text={text.review}
									disabled={disabled}
									onClick={() => {
										viewDays(last);
									}}
								/>
							)}
							<Button
								text={paused ? text.discard : text.clear}
								disabled={disabled}
								onClick={() => {
									try {
										discardBulk(mode, game.id);
										setSaved({ plan: null });
									} catch (error) {
										setSaved({ plan, issue: storageIssue(error) });
									}
								}}
							/>
						</div>
					)}
				</>
			)}
			{reviewing && (
				<Modal
					aria-labelledby='bulk-confirm-title'
					aria-describedby='bulk-confirm-info'
					withBackground
					closeOnBackdropClick={false}
					instantClose
					setIsModalOpened={setReviewing}
					classNameContent={styles.modal}
				>
					<form
						className={styles.form}
						onSubmit={(event) => {
							event.preventDefault();
							start();
						}}
					>
						<h2 id='bulk-confirm-title'>{text.open}</h2>
						<p id='bulk-confirm-info'>{text.explanation}</p>
						<div className={styles.filters}>
							<label>
								{text.period}
								<select
									value={requested}
									onChange={(event) => {
										setRequested(event.currentTarget.value === '30' ? 30 : 7);
									}}
								>
									<option value='7'>{text.week}</option>
									<option value='30'>{text.month}</option>
								</select>
							</label>
						</div>
						{saved.issue && <p role='alert'>{copy[saved.issue]}</p>}
						<Button
							className={styles.primary}
							type='submit'
							text={text.confirm}
							disabled={!enabled}
						/>
						<Button
							text={copy.cancel}
							onClick={() => {
								setReviewing(false);
							}}
						/>
					</form>
				</Modal>
			)}
		</section>
	);
}
