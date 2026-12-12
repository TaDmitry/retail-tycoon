import { useLayoutEffect, useRef, useState } from 'react';

import { readGuest, startGuest } from '@/features/game/session';
import { Button } from '@/shared/ui';

import styles from './Landing.module.scss';
import type { LandingCopy } from './LandingView';

export function GuestActions({ copy, onStart }: { copy: LandingCopy; onStart?: () => void }) {
	const [slot, setSlot] = useState(readGuest);
	const [confirm, setConfirm] = useState(false);
	const [failure, setFailure] = useState<'quota' | 'blocked' | 'changed'>();
	const error = failure ?? (slot.kind === 'saved' || slot.kind === 'empty' ? undefined : slot.kind);
	const cancelRef = useRef<HTMLButtonElement>(null);
	const resetRef = useRef<HTMLButtonElement>(null);
	const retryRef = useRef<HTMLButtonElement>(null);
	const wasConfirming = useRef(false);
	useLayoutEffect(() => {
		if (confirm) cancelRef.current?.focus();
		else if (wasConfirming.current) (resetRef.current ?? retryRef.current)?.focus();
		wasConfirming.current = confirm;
	}, [confirm]);
	function start() {
		if (onStart) {
			onStart();
			return;
		}
		const result = startGuest(slot.raw);
		if (result === 'ok') window.location.assign('?game=guest');
		else {
			setFailure(result);
			setConfirm(false);
		}
	}
	if (confirm)
		return (
			<>
				<p role='alert'>{copy.resetPrompt}</p>
				<Button
					ref={cancelRef}
					text={copy.cancel}
					onClick={() => {
						setConfirm(false);
					}}
				/>
				<Button
					text={copy.resetConfirm}
					className={styles.destructive}
					onClick={start}
				/>
			</>
		);
	return (
		<>
			{error && (
				<>
					<p role='alert'>{copy.game[error]}</p>
					<Button
						ref={retryRef}
						text={copy.retry}
						onClick={() => {
							setFailure(undefined);
							setSlot(readGuest());
						}}
					/>
				</>
			)}
			{slot.kind === 'empty' && !error && (
				<Button
					text={copy.playAsGuest}
					className={styles.primary}
					onClick={start}
				/>
			)}
			{slot.kind === 'saved' && (
				<Button
					text={copy.game.resume}
					className={styles.primary}
					onClick={() => {
						window.location.assign('?game=guest');
					}}
				/>
			)}
			{slot.raw !== null && !failure && (
				<Button
					ref={resetRef}
					text={copy.newGame}
					onClick={() => {
						setConfirm(true);
					}}
				/>
			)}
		</>
	);
}
