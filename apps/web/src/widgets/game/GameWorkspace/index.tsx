'use client';

import { type Game } from '@retail-tycoon/game-core';
import { type ReactNode, useEffect, useState } from 'react';

import { accountGame, readGuest } from '@/features/game/session';
import type en from '@/shared/messages/en';
import { Button, LinkButton, Progress } from '@/shared/ui';

import styles from './GameWorkspace.module.scss';
import { Inventory } from './Inventory';
import { moneyFormatter } from './money';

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
	const [section, setSection] = useState<'overview' | 'inventory'>('overview');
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
	return (
		<div className={styles.shell}>
			<header className={styles.header}>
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
				{intro}
				{game ? (
					<>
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
						<nav
							aria-label={labels.sections}
							className={styles.navigation}
						>
							<Button
								text={labels.overview}
								aria-pressed={section === 'overview'}
								onClick={() => {
									setSection('overview');
								}}
							/>
							<Button
								text={labels.inventory}
								aria-pressed={section === 'inventory'}
								onClick={() => {
									setSection('inventory');
								}}
							/>
						</nav>
						{section === 'inventory' ? (
							<Inventory
								outlet={game.outlet}
								copy={labels}
								locale={locale}
							/>
						) : (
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
