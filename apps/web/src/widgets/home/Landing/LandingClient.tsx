'use client';

import type { Game } from '@retail-tycoon/game-core';
import { type ReactNode, useEffect, useState } from 'react';

import { accountGame, readGuest } from '@/features/game/session';
import { LinkButton, Progress } from '@/shared/ui';

import styles from './Landing.module.scss';
import { type LandingCopy, LandingView } from './LandingView';

export function LandingClient({
	copy,
	languages,
	intro,
	mode,
	locale,
}: {
	copy: LandingCopy;
	languages: ReactNode;
	intro: ReactNode;
	mode?: 'guest' | 'account';
	locale: string;
}) {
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
		if (mode)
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
	if (!mode)
		return (
			<LandingView
				copy={copy}
				languages={languages}
				intro={intro}
				initialState={{ kind: 'checking-viewer' }}
				live
			/>
		);
	const labels = copy.game;
	const money = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' });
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
						<dl className={styles.metrics}>
							<div>
								<dt>{labels.balance}</dt>
								<dd>{money.format(game.businessCents / 100)}</dd>
							</div>
							<div>
								<dt>{labels.personal}</dt>
								<dd>{money.format(game.personalCents / 100)}</dd>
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
						{mode === 'guest' && <p className={styles.status}>{labels.warning}</p>}
					</>
				) : (
					<p role='status'>{game === undefined ? copy.wait : labels.unavailable}</p>
				)}
			</main>
		</div>
	);
}
