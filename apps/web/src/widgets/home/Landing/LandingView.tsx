import { type ReactNode, useId, useState } from 'react';

import type en from '@/shared/messages/en';
import { Button, Modal, Title } from '@/shared/ui';

import styles from './Landing.module.scss';
import {
	type AuthRequest,
	checkLanding,
	type GameRequest,
	type LandingReader,
	type LandingState,
} from './model';

export type LandingCopy = typeof en.home;

type Dialog =
	| { kind: 'play' }
	| { kind: 'auth'; mode: AuthRequest['mode'] }
	| { kind: 'reset'; saveVersion: string };

const primaryLabels = {
	'guest': 'play',
	'empty': 'play',
	'saved': 'continue',
	'checking-viewer': 'wait',
	'checking-save': 'wait',
	'viewer-error': 'retry',
	'save-error': 'retry',
} as const satisfies Record<LandingState['kind'], keyof LandingCopy>;

interface LandingViewProps {
	copy: LandingCopy;
	languages: ReactNode;
	intro: ReactNode;
	initialState: LandingState;
	reader?: LandingReader;
	preview?: boolean;
	onAuthRequest?: (request: AuthRequest) => void;
	onGameRequest?: (request: GameRequest) => void;
}

export function LandingView({
	copy,
	languages,
	intro,
	initialState,
	reader,
	preview = false,
	onAuthRequest,
	onGameRequest,
}: LandingViewProps) {
	const [state, setState] = useState(initialState);
	const [dialog, setDialog] = useState<Dialog | null>(null);
	const [playNotice, setPlayNotice] = useState<'authUnavailable' | 'guestUnavailable' | null>(null);
	const [gameNotice, setGameNotice] = useState(false);
	const dialogTitleId = useId();
	const dialogDescriptionId = useId();

	const checking = state.kind === 'checking-viewer' || state.kind === 'checking-save';
	const failed = state.kind === 'viewer-error' || state.kind === 'save-error';
	const hasAccount =
		state.kind === 'empty' ||
		state.kind === 'saved' ||
		state.kind === 'checking-save' ||
		state.kind === 'save-error';
	const status = {
		'checking-viewer': copy.checkingViewer,
		'checking-save': copy.checkingSave,
		'viewer-error': copy.viewerError,
		'save-error': copy.saveError,
		'guest': '',
		'empty': '',
		'saved': '',
	}[state.kind];

	function setDialogOpen(open: boolean) {
		if (!open) {
			setDialog(null);
			setPlayNotice(null);
		}
	}

	function requestAuth(mode: AuthRequest['mode'], intent: AuthRequest['intent']) {
		if (onAuthRequest) {
			onAuthRequest({ mode, intent });
		} else if (intent === 'play') {
			setPlayNotice('authUnavailable');
		} else {
			setDialog({ kind: 'auth', mode });
		}
	}

	function requestGame(request: GameRequest) {
		if (onGameRequest) {
			if (request.kind === 'start-guest') setDialogOpen(false);
			onGameRequest(request);
		} else if (request.kind === 'start-guest') {
			setPlayNotice('guestUnavailable');
		} else {
			setGameNotice(true);
		}
	}

	function activatePrimary() {
		if (checking) return;

		switch (state.kind) {
			case 'guest':
				setDialog({ kind: 'play' });
				break;
			case 'empty':
				requestGame({ kind: 'start' });
				break;
			case 'saved':
				requestGame({ kind: 'continue', saveVersion: state.saveVersion });
				break;
			case 'viewer-error':
			case 'save-error':
				if (reader) {
					checkLanding(reader, setState).catch(() => {
						setState({ kind: 'viewer-error' });
					});
				}
				break;
		}
	}

	const dialogTitle =
		dialog?.kind === 'play'
			? copy.playDialog
			: dialog?.kind === 'auth'
				? copy[dialog.mode]
				: copy.resetDialog;

	return (
		<div className={styles.shell}>
			<header className={styles.header}>
				<nav
					aria-label={copy.navigation}
					className={styles.navigation}
				>
					{languages}
					{state.kind === 'guest' && (
						<div className={styles.accountActions}>
							<Button
								text={copy.signIn}
								aria-haspopup={onAuthRequest ? undefined : 'dialog'}
								onClick={() => {
									requestAuth('signIn', 'home');
								}}
							/>
							<Button
								text={copy.register}
								className={styles.registration}
								aria-haspopup={onAuthRequest ? undefined : 'dialog'}
								onClick={() => {
									requestAuth('register', 'home');
								}}
							/>
						</div>
					)}
					{hasAccount && (
						<details className={styles.account}>
							<summary>{copy.account}</summary>
							<p>{copy.accountUnavailable}</p>
						</details>
					)}
				</nav>
			</header>

			<main className={styles.main}>
				{preview && <p className={styles.preview}>{copy.preview}</p>}
				{intro}
				<div className={styles.playActions}>
					<Button
						className={styles.primary}
						text={copy[primaryLabels[state.kind]]}
						aria-disabled={checking || (failed && !reader) ? true : undefined}
						aria-haspopup={state.kind === 'guest' ? 'dialog' : undefined}
						onClick={activatePrimary}
					/>
					{state.kind === 'saved' && (
						<Button
							text={copy.newGame}
							aria-haspopup='dialog'
							onClick={() => {
								setDialog({ kind: 'reset', saveVersion: state.saveVersion });
							}}
						/>
					)}
				</div>
				<div
					className={styles.status}
					role='status'
				>
					{status || (gameNotice && copy.gameUnavailable)}
				</div>
			</main>

			{dialog && (
				<Modal
					aria-labelledby={dialogTitleId}
					aria-describedby={dialogDescriptionId}
					setIsModalOpened={setDialogOpen}
					classNameContent={styles.modalContent}
					withBackground
				>
					<div className={styles.dialog}>
						<Title
							tag='h2'
							align='Left'
							className={styles.dialogTitle}
							id={dialogTitleId}
						>
							{dialogTitle}
						</Title>
						<p id={dialogDescriptionId}>
							{dialog.kind === 'play'
								? copy.playPrompt
								: dialog.kind === 'auth'
									? copy.authUnavailable
									: copy.resetPrompt}
						</p>
						{dialog.kind === 'play' && (
							<>
								<Button
									text={copy.playAsGuest}
									className={styles.primary}
									onClick={() => {
										requestGame({ kind: 'start-guest' });
									}}
								/>
								<div
									className={styles.status}
									role='status'
								>
									{playNotice && copy[playNotice]}
								</div>
							</>
						)}
						<div className={styles.dialogActions}>
							{dialog.kind === 'play' && (
								<>
									<Button
										text={copy.signIn}
										onClick={() => {
											requestAuth('signIn', 'play');
										}}
									/>
									<Button
										text={copy.register}
										onClick={() => {
											requestAuth('register', 'play');
										}}
									/>
								</>
							)}
							<Button
								text={dialog.kind === 'reset' ? copy.cancel : copy.close}
								onClick={() => {
									setDialogOpen(false);
								}}
							/>
							{dialog.kind === 'reset' && (
								<Button
									text={copy.resetConfirm}
									className={styles.destructive}
									onClick={() => {
										setDialogOpen(false);
										requestGame({ kind: 'replace', saveVersion: dialog.saveVersion });
									}}
								/>
							)}
						</div>
					</div>
				</Modal>
			)}
		</div>
	);
}
