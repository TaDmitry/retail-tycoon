import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { type GuestSlot, readGuest, startGuest } from '@/features/game/session';
import { Button } from '@/shared/ui';

import styles from './Landing.module.scss';
import type { LandingCopy } from './LandingView';

export function GuestActions({ copy, onStart }: { copy: LandingCopy; onStart?: () => void }) {
	const [slot, setSlot] = useState<GuestSlot>();
	const [loadAttempt, setLoadAttempt] = useState(0);
	const [busy, setBusy] = useState(false);
	const lifetime = useRef<AbortController | null>(null);
	const pending = useRef(false);
	const [confirm, setConfirm] = useState(false);
	const [failure, setFailure] = useState<'quota' | 'blocked' | 'changed'>();
	const error =
		failure ??
		(slot?.kind === 'saved'
			? slot.inconsistent
				? 'inconsistent'
				: undefined
			: slot?.kind === 'empty'
				? undefined
				: slot?.kind);
	const cancelRef = useRef<HTMLButtonElement>(null);
	const resetRef = useRef<HTMLButtonElement>(null);
	const retryRef = useRef<HTMLButtonElement>(null);
	const wasConfirming = useRef(false);
	useEffect(() => {
		const controller = new AbortController();
		lifetime.current = controller;
		readGuest()
			.then((current) => {
				if (!controller.signal.aborted) setSlot(current);
			})
			.catch(() => {
				if (!controller.signal.aborted) setSlot({ kind: 'blocked', raw: null });
			});
		return () => {
			controller.abort();
		};
	}, [loadAttempt]);
	useLayoutEffect(() => {
		if (confirm) cancelRef.current?.focus();
		else if (wasConfirming.current) (resetRef.current ?? retryRef.current)?.focus();
		wasConfirming.current = confirm;
	}, [confirm]);
	function start() {
		const signal = lifetime.current?.signal;
		if (!slot || !signal || signal.aborted || pending.current) return;
		if (onStart) {
			onStart();
			return;
		}
		let navigating = false;
		pending.current = true;
		setBusy(true);
		startGuest(slot.raw)
			.then((result) => {
				if (signal.aborted) return;
				if (result === 'ok') {
					window.location.assign('?game=guest');
					navigating = true;
				} else {
					setFailure(result);
					setConfirm(false);
				}
			})
			.catch(() => {
				if (!signal.aborted) {
					setFailure('blocked');
					setConfirm(false);
				}
			})
			.finally(() => {
				if (!navigating && !signal.aborted && lifetime.current?.signal === signal) {
					pending.current = false;
					setBusy(false);
				}
			});
	}
	if (!slot) return <p role='status'>{copy.wait}</p>;
	if (confirm)
		return (
			<>
				<p role='alert'>{copy.resetPrompt}</p>
				<Button
					ref={cancelRef}
					text={copy.cancel}
					disabled={busy}
					onClick={() => {
						setConfirm(false);
					}}
				/>
				<Button
					text={busy ? copy.wait : copy.resetConfirm}
					disabled={busy}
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
							lifetime.current?.abort();
							setFailure(undefined);
							setSlot(undefined);
							setLoadAttempt((attempt) => attempt + 1);
						}}
					/>
				</>
			)}
			{slot.kind === 'empty' && !error && (
				<Button
					text={busy ? copy.wait : copy.playAsGuest}
					disabled={busy}
					className={styles.primary}
					onClick={start}
				/>
			)}
			{slot.kind === 'saved' && slot.guestPressure && (
				<p role='status'>{copy.game.guestPressure}</p>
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
