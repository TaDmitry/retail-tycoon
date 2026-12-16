'use client';

import {
	campaignRentDay,
	type Command,
	type FinanceFilter,
	type Game,
	gameEconomy,
	type Intent,
	matches,
} from '@retail-tycoon/game-core';
import clsx from 'clsx';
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
import { BulkAdvance } from './BulkAdvance';
import { CampaignSummary } from './CampaignSummary';
import { Journal, Kiosk } from './Day';
import { Finance } from './Finance';
import { FirstDayGuide, readGuidePreference, saveGuidePreference } from './FirstDayGuide';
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
	const [guideHidden, setGuideHidden] = useState(readGuidePreference);
	const [priceVisited, setPriceVisited] = useState<string>();
	const focusPanel = useRef<string | null>(null);
	const [linkedPurchase, setLinkedPurchase] = useState<FinanceFilter>();
	const [game, setGame] = useState<Game | null>();
	const [loadIssue, setLoadIssue] = useState<
		'empty' | 'blocked' | 'invalid' | 'incompatible' | 'network'
	>();
	const [loadAttempt, reloadSave] = useState(0);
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
				return slot.kind === 'saved' ? { game: slot.game } : { game: null, issue: slot.kind };
			}
			const value = await accountGame(undefined, controller.signal);
			return { game: value, issue: value ? undefined : ('empty' as const) };
		}
		load()
			.then(({ game: loaded, issue }) => {
				if (!controller.signal.aborted) {
					setLoadIssue(issue);
					setGame(loaded);
				}
			})
			.catch(() => {
				if (!controller.signal.aborted) {
					setLoadIssue('network');
					setGame(null);
				}
			});
		return () => {
			controller.abort();
			window.removeEventListener('pageshow', restore);
		};
	}, [mode, loadAttempt]);
	useEffect(() => {
		const heading = focusPanel.current;
		if (!heading) return;
		focusPanel.current = null;
		document.getElementById(heading)?.focus();
	}, [section, selectedDay]);
	const nextRentDay = game && outlet ? campaignRentDay(game, outlet.rent) : null;
	const labels = copy.game;
	const money = moneyFormatter(locale);
	const [busy, setBusy] = useState(false);
	const [bulkNeedsReload, setBulkNeedsReload] = useState(false);
	const [error, setError] = useState<Extract<ChangeResult, { error: string }>['error']>();
	const [lastAction, setLastAction] = useState<Intent['kind']>();
	const [success, setSuccess] = useState<Intent['kind']>();
	const pending = useRef(false);
	const last = useRef<Command | null>(null);
	const controls: Controls = {
		busy: busy || bulkNeedsReload || game?.status !== 'active',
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
			if (pending.current || bulkNeedsReload || !game) return;
			if (
				intent.kind === 'continue-free-play'
					? game.status !== 'complete' || game.freePlay
					: game.status !== 'active'
			)
				return;
			pending.current = true;
			setLastAction(intent.kind);
			setBusy(true);
			controls.clear();
			const cmd = {
				...intent,
				gameId: game.id,
				revision: game.revision,
				outletId:
					intent.kind === 'withdraw' ||
					intent.kind === 'advance' ||
					intent.kind === 'continue-free-play'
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
	const firstDay = game?.reports.length === 0;
	function viewPurchase(filter: FinanceFilter) {
		controls.clear();
		setLinkedPurchase(filter);
		setSection('finances');
	}
	const guideDestination =
		!firstDay || guideHidden
			? undefined
			: outlet?.stock.some(({ quantity }) => quantity > 0)
				? priceVisited === game.id
					? 'day'
					: 'inventory'
				: 'purchases';
	function showGuide(visible: boolean) {
		setGuideHidden(!visible);
		saveGuidePreference(!visible);
	}
	function closeDay() {
		if (!game) return;
		controls.submit({ kind: 'advance', day: game.day }, () => {
			if (firstDay) showGuide(false);
			focusPanel.current = 'day-report-title';
			setSelectedDay(game.day);
			setSection('journal');
		});
	}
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
							{game.freePlay ? (
								<strong>
									{labels.ending.freePlay} · {labels.day} {game.day}
								</strong>
							) : (
								<label>
									{labels.day} {game.day} {labels.of} {game.start.campaignDays}
									<Progress
										value={game.day}
										max={game.start.campaignDays}
									/>
								</label>
							)}
							<p>
								{labels.balance} · <strong>{money(game.businessCents)}</strong>
							</p>
							{game.status !== 'active' ? (
								<strong>{game.status === 'bankrupt' ? labels.bankrupt : labels.finished}</strong>
							) : (
								<Button
									className={clsx(styles.primary, guideDestination === 'day' && styles.guideTarget)}
									disabled={controls.busy}
									text={busy && lastAction === 'advance' ? labels.running : labels.nextDay}
									onClick={closeDay}
								/>
							)}
						</div>
						{(lastAction === 'advance' || lastAction === 'continue-free-play') && controls.feedback}
						{bulkNeedsReload && (
							<div role='alert'>
								{labels.bulk.reloadRequired}{' '}
								<Button
									text={labels.reload}
									onClick={() => {
										window.location.reload();
									}}
								/>
							</div>
						)}
						<BulkAdvance
							key={mode + ':' + game.id}
							mode={mode}
							game={game}
							copy={labels}
							locale={locale}
							disabled={busy || bulkNeedsReload}
							begin={(recovery) => {
								if (pending.current || bulkNeedsReload || (!recovery && game.status !== 'active'))
									return false;
								pending.current = true;
								controls.clear();
								setBusy(true);
								return true;
							}}
							finish={async (signal, refresh) => {
								const stillInGame = () => !signal.aborted;
								try {
									if (!refresh || !stillInGame()) return;
									const slot = mode === 'guest' ? readGuest() : null;
									const latest =
										mode === 'account'
											? await accountGame(undefined, signal)
											: slot?.kind === 'saved'
												? slot.game
												: null;
									if (!stillInGame()) return;
									if (latest?.id !== game.id) throw new Error('Save unavailable');
									if (firstDay && latest.reports.length) showGuide(false);
									setGame((current) =>
										current?.id === latest.id && current.revision <= latest.revision
											? latest
											: current
									);
								} catch {
									if (!signal.aborted) {
										setBulkNeedsReload(true);
									}
								} finally {
									pending.current = false;
									if (!signal.aborted) setBusy(false);
								}
							}}
							viewDays={(day) => {
								controls.clear();
								focusPanel.current = 'day-report-title';
								setSelectedDay(day);
								setSection('journal');
							}}
						/>
						<CampaignSummary
							key={game.id}
							game={game}
							mode={mode}
							copy={labels}
							locale={locale}
							disabled={busy || bulkNeedsReload}
							continueGame={() => {
								controls.submit({ kind: 'continue-free-play' });
							}}
						/>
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
									className={
										item === 'automation'
											? styles.automationTab
											: item === guideDestination
												? styles.guideTarget
												: undefined
									}
									text={labels[item]}
									disabled={busy}
									aria-pressed={section === item}
									onClick={() => {
										controls.clear();
										if (item === 'inventory') setPriceVisited(game.id);
										setSection(item);
										setSelectedDay(undefined);
										setLinkedPurchase(undefined);
									}}
								/>
							))}
						</nav>
						{success && (
							<strong role='status'>
								{success === 'reset-adaptation'
									? labels.adapt.resetDone
									: success === 'continue-free-play'
										? labels.ending.started
										: success === 'supply-contract'
											? labels.supply.created
											: success === 'cancel-supply'
												? labels.supply.cancelled
												: labels[success]}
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
								viewPurchase={viewPurchase}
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
								mode={mode}
								viewPurchase={viewPurchase}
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
									guide={
										<FirstDayGuide
											game={game}
											outlet={outlet}
											copy={labels}
											visitedPrice={priceVisited === game.id}
											disabled={busy || bulkNeedsReload}
											hidden={guideHidden}
											show={() => {
												showGuide(true);
											}}
											hide={() => {
												showGuide(false);
											}}
											act={(step) => {
												if (step === 'day') {
													closeDay();
													return;
												}
												controls.clear();
												if (step === 'stock') {
													focusPanel.current = 'purchase-title';
													setSection('purchases');
												} else if (step === 'price') {
													focusPanel.current = 'inventory-heading';
													setPriceVisited(game.id);
													setSection('inventory');
												} else {
													focusPanel.current = 'day-report-title';
													setSelectedDay(undefined);
													setSection('journal');
												}
											}}
										/>
									}
								/>
								{game.status === 'active' && !game.freePlay && (
									<p>
										<strong>
											{labels.ending.target} · {money(gameEconomy(game).targetCapitalCents)}
										</strong>{' '}
										{labels.ending.targetHint}
									</p>
								)}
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
				) : game === undefined ? (
					<p role='status'>{copy.wait}</p>
				) : (
					<section
						className={styles.sessionRecovery}
						aria-labelledby='recovery-title'
					>
						<h2 id='recovery-title'>{labels.unavailable}</h2>
						<p role={loadIssue === 'empty' ? 'status' : 'alert'}>
							{loadIssue === 'empty'
								? labels.shop.noSave
								: loadIssue === 'network' || loadIssue === undefined
									? labels.shop.loadError
									: labels[loadIssue]}
						</p>
						<Button
							text={labels.shop.retry}
							onClick={() => {
								setGame(undefined);
								reloadSave((value) => value + 1);
							}}
						/>
					</section>
				)}
			</main>
		</div>
	);
}
