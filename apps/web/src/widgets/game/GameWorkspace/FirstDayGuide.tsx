import type { Game, TradingOutlet } from '@retail-tycoon/game-core';
import { useRef, useState } from 'react';

import type en from '@/shared/messages/en';
import { Button } from '@/shared/ui';

import styles from './GameWorkspace.module.scss';

type Copy = typeof en.home.game;
type Step = 'stock' | 'price' | 'day' | 'report';
const preference = 'retail.first-day-guide.v1';

export function readGuidePreference() {
	try {
		return typeof window !== 'undefined' && window.localStorage.getItem(preference) === 'skip';
	} catch {
		return false;
	}
}

export function saveGuidePreference(hidden: boolean) {
	try {
		if (hidden) window.localStorage.setItem(preference, 'skip');
		else window.localStorage.removeItem(preference);
	} catch {
		// Optional help stays usable when persistent preferences are unavailable.
	}
}

export function FirstDayGuide({
	game,
	outlet,
	copy,
	visitedPrice,
	disabled,
	hidden,
	show,
	hide,
	act,
}: {
	game: Game;
	outlet: TradingOutlet;
	copy: Copy;
	visitedPrice: boolean;
	disabled: boolean;
	hidden: boolean;
	show: () => void;
	hide: () => void;
	act: (step: Step) => void;
}) {
	const text = copy.guide;
	const hasReport = game.reports.length > 0;
	const isStocked = outlet.stock.some(({ quantity }) => quantity > 0);
	const [reopened, setReopened] = useState(false);
	const reopen = useRef<HTMLButtonElement>(null);
	const guide = useRef<HTMLElement>(null);
	const step: Step = hasReport ? 'report' : !isStocked ? 'stock' : !visitedPrice ? 'price' : 'day';
	const stages = { stock: 1, price: 2, day: 3, report: 3 };
	if (hidden || (hasReport && !reopened))
		return (
			<Button
				ref={reopen}
				text={text.reopen}
				onClick={() => {
					setReopened(true);
					show();
					requestAnimationFrame(() => {
						guide.current?.focus();
					});
				}}
			/>
		);
	return (
		<section
			className={styles.firstDayGuide}
			aria-labelledby='first-day-guide-heading'
			ref={guide}
			tabIndex={-1}
		>
			<h3 id='first-day-guide-heading'>{text.heading}</h3>
			<p>
				{text.step} {stages[step]} / 3 · {text[step].title}
			</p>
			<p>{text[step].help}</p>
			<div className={styles.guideActions}>
				<Button
					text={text[step].action}
					className={styles.primary}
					disabled={disabled}
					onClick={() => {
						act(step);
					}}
				/>
				<Button
					text={text.skip}
					onClick={() => {
						hide();
						requestAnimationFrame(() => {
							reopen.current?.focus();
						});
					}}
				/>
			</div>
		</section>
	);
}
