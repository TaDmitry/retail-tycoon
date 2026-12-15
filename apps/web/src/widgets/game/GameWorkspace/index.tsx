'use client';

import { type Command, type Game, type Intent, matches } from '@retail-tycoon/game-core';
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

import { Journal, Kiosk } from './Day';
import { Finance } from './Finance';
import styles from './GameWorkspace.module.scss';
import { Inventory } from './Inventory';
import { moneyFormatter } from './money';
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
		'overview' | 'inventory' | 'purchases' | 'journal' | 'finances'
	>('overview');
	const [selectedDay, setSelectedDay] = useState<number>();
	const [game, setGame] = useState<Game | null>();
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
				outletId: intent.kind === 'withdraw' ? null : game.outlet.id,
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
					done();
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
				{game ? (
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
						<nav
							aria-label={labels.sections}
							className={styles.navigation}
						>
							{(['overview', 'purchases', 'inventory', 'journal', 'finances'] as const).map(
								(item) => (
									<Button
										key={item}
										text={labels[item]}
										disabled={busy || (game.status !== 'active' && item === 'purchases')}
										aria-pressed={section === item}
										onClick={() => {
											controls.clear();
											setSection(item);
											setSelectedDay(undefined);
										}}
									/>
								)
							)}
						</nav>
						{success && <strong role='status'>{labels[success]}</strong>}
						{section === 'finances' ? (
							<Finance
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
								game={game}
								copy={labels}
								locale={locale}
								controls={controls}
							/>
						) : section === 'inventory' ? (
							<Inventory
								controls={controls}
								outlet={game.outlet}
								copy={labels}
								locale={locale}
							/>
						) : (
							<>
								<Kiosk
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
										<dd>{labels[game.outlet.tenure]}</dd>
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
