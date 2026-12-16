'use client';

import {
	campaignRentDay,
	type Command,
	type FinanceFilter,
	type Game,
	type Intent,
	matches,
} from '@retail-tycoon/game-core';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import {
	accountGame,
	type ChangeResult,
	playAccount,
	playGuest,
	readGuest,
} from '@/features/game/session';
import type en from '@/shared/messages/en';
import { Button, LinkButton, Progress } from '@/shared/ui';

import { Automation } from './Automation';
import { Journal, Kiosk } from './Day';
import { Finance } from './Finance';
import styles from './GameWorkspace.module.scss';
import { Inventory } from './Inventory';
import { moneyFormatter } from './money';
import { Progression } from './Progression';
import { type Controls, Purchases } from './Trade';

export function GameWorkspace({
	copy,
	languages,
	intro,
	mode,
	locale,
}: {
	copy: typeof en.home;
	languages: ReactNode;
	intro: ReactNode;
	mode: 'guest' | 'account';
	locale: string;
}) {
	const [section, setSection] = useState<
		'overview' | 'inventory' | 'purchases' | 'journal' | 'finances' | 'progression' | 'automation'
	>('overview');
	const [selectedDay, setSelectedDay] = useState<number>();
	const [linkedPurchase, setLinkedPurchase] = useState<FinanceFilter>();
	const [game, setGame] = useState<Game | null>();
	const [selected, selectOutlet] = useState<{ gameId: string; outletId: number }>();
	const outlet =
		game?.outlets.find((item) => selected?.gameId === game.id && item.id === selected.outletId) ??
		game?.outlets[0];
	useEffect(() => {
		function restore(event: PageTransitionEvent) {
			if (event.persisted) window.location.reload();
		}
		window.addEventListener('pageshow', restore);
		const controller = new AbortController();
		async function load() {
			if (mode === 'guest') {
				const slot = readGuest();
				return slot.kind === 'saved' ? slot.game : null;
			}
			return accountGame(undefined, controller.signal);
		}
		load()
			.then(setGame)
			.catch(() => {
				if (!controller.signal.aborted) setGame(null);
			});
		return () => {
			controller.abort();
			window.removeEventListener('pageshow', restore);
		};
	}, [mode]);
	const nextRentDay = game && outlet ? campaignRentDay(game, outlet.rent) : null;
	const labels = copy.game;
	const money = moneyFormatter(locale);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<Extract<ChangeResult, { error: string }>['error']>();
	const [lastAction, setLastAction] = useState<Intent['kind']>();
	const [success, setSuccess] = useState<Intent['kind']>();
	const pending = useRef(false);
	const last = useRef<Command | null>(null);
	const controls: Controls = {
		busy: busy || game?.status !== 'active',
		pending: busy,
		clear() {
			setError(undefined);
			setSuccess(undefined);
		},
		feedback: error ? (
			<div role='alert'>
				{labels[error]}{' '}
				{['network', 'changed', 'quote', 'reuse'].includes(error) && (
					<Button
						text={labels.reload}
						onClick={() => {
							window.location.reload();
						}}
					/>
				)}
			</div>
		) : null,
		submit(intent, done) {
			if (pending.current || game?.status !== 'active') return;
			pending.current = true;
			setLastAction(intent.kind);
			setBusy(true);
			controls.clear();
			const cmd = {
				...intent,
				gameId: game.id,
				revision: game.revision,
				outletId:
					intent.kind === 'withdraw' || intent.kind === 'advance'
						? null
						: intent.kind === 'open'
							? 2
							: intent.kind === 'upgrade'
								? game.outlets[0].id
								: (outlet?.id ?? game.outlets[0].id),
				commandId: crypto.randomUUID(),
			};
			if (last.current && matches(last.current, { ...cmd, commandId: last.current.commandId }))
				cmd.commandId = last.current.commandId;
			last.current = cmd;
			const request = mode === 'guest' ? Promise.resolve(playGuest(cmd)) : playAccount(cmd);
			request
				.then((result) => {
					if ('error' in result) {
						setError(result.error);
						return;
					}
					last.current = null;
					setGame((current) =>
						current?.id === result.game.id && current.revision <= result.game.revision
							? result.game
							: current
					);
					setSuccess(intent.kind);
					done?.();
				})
				.catch(() => {
					setError('network');
				})
				.finally(() => {
					pending.current = false;
					setBusy(false);
				});
		},
	};
	return (
		<div className={styles.shell}>
			<header className={styles.header}>
				{intro}
				<nav
					aria-label={copy.navigation}
					className={styles.navigation}
				>
					{languages}
					<LinkButton
						href='/'
						text={labels.home}
					/>
				</nav>
			</header>
			<main className={styles.main}>
				{game && outlet ? (
					<>
						<div className={styles.toolbar}>
							<strong>{mode === 'guest' ? labels.guestMode : labels.accountMode}</strong>
							<label>
								{labels.day} {game.day} {labels.of} {game.start.campaignDays}
								<Progress
									value={game.day}
									max={game.start.campaignDays}
								/>
							</label>
							<p>
								{labels.balance} · <strong>{money(game.businessCents)}</strong>
							</p>
							{game.status !== 'active' ? (
								<strong>{game.status === 'bankrupt' ? labels.bankrupt : labels.finished}</strong>
							) : (
								<Button
									className={styles.primary}
									disabled={busy}
									text={busy && lastAction === 'advance' ? labels.running : labels.nextDay}
									onClick={() => {
										controls.submit({ kind: 'advance', day: game.day }, () => {
											setSelectedDay(game.day);
											setSection('journal');
										});
									}}
								/>
							)}
						</div>
						{lastAction === 'advance' && controls.feedback}
						{game.outlets.length > 1 && (
							<div className={styles.filters}>
								<label>
									{labels.activeOutlet}
									<select
										value={outlet.id}
										disabled={busy}
										onChange={(event) => {
											selectOutlet({
												gameId: game.id,
												outletId: Number(event.currentTarget.value),
											});
											controls.clear();
										}}
									>
										{game.outlets.map((item) => (
											<option
												key={item.id}
												value={item.id}
											>
												{labels[item.type]} {item.id}
											</option>
										))}
									</select>
								</label>
							</div>
						)}
						<nav
							aria-label={labels.sections}
							className={styles.navigation}
						>
							{(
								[
									'overview',
									'purchases',
									'inventory',
									'journal',
									'finances',
									'progression',
									'automation',
								] as const
							).map((item) => (
								<Button
									key={item}
									className={item === 'automation' ? styles.automationTab : undefined}
									text={labels[item]}
									disabled={busy || (game.status !== 'active' && item === 'purchases')}
									aria-pressed={section === item}
									onClick={() => {
										controls.clear();
										setSection(item);
										setSelectedDay(undefined);
										setLinkedPurchase(undefined);
									}}
								/>
							))}
						</nav>
						{success && (
							<strong role='status'>
								{success === 'reset-adaptation' ? labels.adapt.resetDone : labels[success]}
							</strong>
						)}
						{section === 'automation' ? (
							<Automation
								game={game}
								outlet={outlet}
								mode={mode}
								locale={locale}
								copy={labels}
								controls={{
									...controls,
									feedback:
										lastAction === 'rule' || lastAction === 'reset-adaptation'
											? controls.feedback
											: null,
								}}
								viewPurchase={(filter) => {
									controls.clear();
									setLinkedPurchase(filter);
									setSection('finances');
								}}
							/>
						) : section === 'progression' ? (
							<Progression
								game={game}
								copy={labels}
								locale={locale}
								controls={controls}
							/>
						) : section === 'finances' ? (
							<Finance
								key={linkedPurchase?.query}
								initialFilter={linkedPurchase}
								game={game}
								mode={mode}
								locale={locale}
								copy={labels}
								controls={controls}
							/>
						) : section === 'journal' ? (
							<Journal
								game={game}
								copy={labels}
								locale={locale}
								selected={selectedDay}
								select={setSelectedDay}
							/>
						) : section === 'purchases' ? (
							<Purchases
								key={outlet.id}
								outlet={outlet}
								game={game}
								copy={labels}
								locale={locale}
								controls={controls}
							/>
						) : section === 'inventory' ? (
							<Inventory
								controls={controls}
								key={outlet.id}
								outlet={outlet}
								copy={labels}
								locale={locale}
							/>
						) : (
							<>
								<Kiosk
									outlet={outlet}
									game={game}
									copy={labels}
									locale={locale}
								/>
								<dl className={styles.metrics}>
									<div>
										<dt>{labels.personal}</dt>
										<dd>{money(game.personalCents)}</dd>
									</div>
									<div>
										<dt>{labels.stage}</dt>
										<dd>{labels[game.stage]}</dd>
									</div>
									<div>
										<dt>{labels.outlet}</dt>
										<dd>
											{labels[outlet.type]} · {labels[outlet.tenure]}
										</dd>
									</div>
									<div>
										<dt>{labels.finance.nextRent}</dt>
										<dd>
											{nextRentDay === null
												? labels.finance.noPayment
												: money(outlet.rent.amountCents) +
													' · ' +
													labels.day +
													' ' +
													String(nextRentDay)}
										</dd>
									</div>
								</dl>
							</>
						)}
						{mode === 'guest' && <p className={styles.status}>{labels.warning}</p>}
					</>
				) : (
					<p role='status'>{game === undefined ? copy.wait : labels.unavailable}</p>
				)}
			</main>
		</div>
	);
}
