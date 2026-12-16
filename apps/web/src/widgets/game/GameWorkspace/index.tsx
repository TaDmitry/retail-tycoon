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
import { Button, Icon, LinkButton, Progress } from '@/shared/ui';

import { Automation } from './Automation';
import { BulkAdvance } from './BulkAdvance';
import { CampaignSummary } from './CampaignSummary';
import { Journal, Kiosk } from './Day';
import { EventJournal } from './Events';
import { Finance } from './Finance';
import { FirstDayGuide, readGuidePreference, saveGuidePreference } from './FirstDayGuide';
import styles from './GameWorkspace.module.scss';
import { Inventory } from './Inventory';
import { Marketing } from './Marketing';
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
		| 'overview'
		| 'inventory'
		| 'purchases'
		| 'journal'
		| 'finances'
		| 'progression'
		| 'automation'
		| 'marketing'
	>('overview');
	const [eventsOpen, setEventsOpen] = useState(false);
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
	const [guestInconsistent, setGuestInconsistent] = useState(false);
	const [guestPressure, setGuestPressure] = useState(false);
	const lifetime = useRef<AbortSignal | null>(null);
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
		lifetime.current = controller.signal;
		async function load() {
			if (mode === 'guest') {
				const slot = await readGuest();
				return slot.kind === 'saved'
					? {
							game: slot.game,
							inconsistent: slot.inconsistent === true,
							pressure: slot.guestPressure === true,
						}
					: { game: null, issue: slot.kind };
			}
			const value = await accountGame(undefined, controller.signal);
			return { game: value, issue: value ? undefined : ('empty' as const) };
		}
		load()
			.then(({ game: loaded, issue, inconsistent, pressure }) => {
				if (!controller.signal.aborted) {
					setLoadIssue(issue);
					setGuestInconsistent(inconsistent === true);
					setGuestPressure(pressure === true);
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
	}, [section, selectedDay, eventsOpen]);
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
		busy: busy || bulkNeedsReload || guestInconsistent || game?.status !== 'active',
		pending: busy,
		clear() {
			setError(undefined);
			setSuccess(undefined);
		},
		feedback: error ? (
			<div role='alert'>
				{labels[error]}{' '}
				{['network', 'changed', 'quote', 'reuse', 'campaignChanged'].includes(error) && (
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
			const signal = lifetime.current;
			if (
				!signal ||
				signal.aborted ||
				pending.current ||
				bulkNeedsReload ||
				guestInconsistent ||
				!game
			)
				return;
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
			const request = mode === 'guest' ? playGuest(cmd) : playAccount(cmd);
			request
				.then((result) => {
					if (signal.aborted) return;
					if ('error' in result) {
						if (mode === 'guest' && result.error === 'inconsistent') setGuestInconsistent(true);
						setError(result.error);
						return;
					}
					last.current = null;
					if (mode === 'guest') setGuestPressure(result.guestPressure === true);
					setGame((current) =>
						current?.id === result.game.id && current.revision <= result.game.revision
							? result.game
							: current
					);
					setSuccess(intent.kind);
					done?.();
				})
				.catch(() => {
					if (!signal.aborted) setError('network');
				})
				.finally(() => {
					if (!signal.aborted && lifetime.current === signal) {
						pending.current = false;
						setBusy(false);
					}
				});
		},
	};
	const firstDay = game?.reports.length === 0;
	function viewPurchase(filter: FinanceFilter) {
		controls.clear();
		focusPanel.current = 'finance-title';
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
	function openEvents() {
		controls.clear();
		focusPanel.current = 'event-journal-title';
		setEventsOpen(true);
		setSection('journal');
	}
	function openDay(day?: number) {
		focusPanel.current = 'day-report-title';
		setSelectedDay(day);
		setEventsOpen(false);
		setSection('journal');
	}
	function closeDay() {
		if (!game) return;
		controls.submit({ kind: 'advance', day: game.day }, () => {
			if (firstDay) showGuide(false);
			openDay(game.day);
		});
	}
	return (
		<div className={styles.shell}>
			<header className={styles.header}>
				<div className={styles.gameBrand}>
					<span aria-hidden='true'>RT</span>
					<div>
						<small>{labels.world.board}</small>
						{intro}
					</div>
				</div>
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
									className={clsx(
										styles.primary,
										styles.dayAction,
										guideDestination === 'day' && styles.guideTarget
									)}
									icon={
										<Icon
											icon='FlashOutline'
											decorative
										/>
									}
									disabled={controls.busy}
									text={busy && lastAction === 'advance' ? labels.running : labels.nextDay}
									onClick={closeDay}
								/>
							)}
						</div>
						{(lastAction === 'advance' || lastAction === 'continue-free-play') && controls.feedback}
						{guestInconsistent && <p role='alert'>{labels.inconsistent}</p>}
						{guestPressure && (
							<p
								className={styles.storageNotice}
								role='status'
							>
								{labels.guestPressure}
							</p>
						)}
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
							disabled={busy || bulkNeedsReload || guestInconsistent}
							begin={(recovery) => {
								if (
									pending.current ||
									bulkNeedsReload ||
									guestInconsistent ||
									(!recovery && game.status !== 'active')
								)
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
									const slot = mode === 'guest' ? await readGuest() : null;
									const latest =
										mode === 'account'
											? await accountGame(undefined, signal)
											: slot?.kind === 'saved'
												? slot.game
												: null;
									if (!stillInGame()) return;
									if (latest?.id !== game.id) throw new Error('Save unavailable');
									if (slot?.kind === 'saved') {
										setGuestInconsistent(slot.inconsistent === true);
										setGuestPressure(slot.guestPressure === true);
									}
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
							viewDays={openDay}
						/>
						<CampaignSummary
							key={game.id}
							game={game}
							mode={mode}
							copy={labels}
							locale={locale}
							disabled={busy || bulkNeedsReload || guestInconsistent}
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
							className={clsx(styles.navigation, styles.rail)}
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
									'marketing',
								] as const
							).map((item) => (
								<Button
									key={item}
									className={item === guideDestination ? styles.guideTarget : undefined}
									text={labels[item]}
									disabled={busy}
									aria-pressed={section === item}
									onClick={() => {
										controls.clear();
										if (item === 'inventory') setPriceVisited(game.id);
										setSection(item);
										setEventsOpen(false);
										setSelectedDay(undefined);
										setLinkedPurchase(undefined);
									}}
								/>
							))}
						</nav>
						<div className={styles.panel}>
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
								<div className={styles.panelFlow}>
									<nav
										aria-label={labels.events.views}
										className={styles.filters}
									>
										<Button
											text={labels.events.report}
											aria-pressed={!eventsOpen}
											onClick={() => {
												setEventsOpen(false);
											}}
										/>
										<Button
											text={labels.events.subview}
											aria-pressed={eventsOpen}
											onClick={openEvents}
										/>
									</nav>
									{eventsOpen ? (
										<EventJournal
											copy={labels}
											locale={locale}
											mode={mode}
											game={game}
											viewPurchase={viewPurchase}
										/>
									) : (
										<Journal
											game={game}
											copy={labels}
											locale={locale}
											selected={selectedDay}
											select={setSelectedDay}
											openEvents={openEvents}
										/>
									)}
								</div>
							) : section === 'marketing' ? (
								<Marketing
									key={outlet.id}
									game={game}
									outlet={outlet}
									controls={controls}
									locale={locale}
									copy={labels}
									viewPurchase={viewPurchase}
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
									game={game}
									controls={controls}
									key={outlet.id}
									outlet={outlet}
									copy={labels}
									locale={locale}
								/>
							) : (
								<>
									<Kiosk
										openReport={(day) => {
											controls.clear();
											openDay(day);
										}}
										openEvents={openEvents}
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
												disabled={busy || bulkNeedsReload || guestInconsistent}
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
														openDay();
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
												{labels[outlet.type]} ·{' '}
												{outlet.type === 'kiosk' ? labels[outlet.tenure] : labels.rentedStore}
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
						</div>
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
