import {
	type MouseEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';

import { AccountForm, accountRequest, type AccountViewer } from '@/features/auth/account';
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

type Dialog = (
	{ kind: 'play' } | ({ kind: 'auth' } & AuthRequest) | { kind: 'reset'; saveVersion: string }
) & { opener: HTMLButtonElement };

const primaryLabels = {
	'guest': 'play',
	'account': 'play',
	'empty': 'play',
	'saved': 'continue',
	'checking-viewer': 'wait',
	'checking-save': 'wait',
	'viewer-error': 'retry',
	'save-error': 'retry',
} as const satisfies Record<LandingState['kind'], keyof Omit<LandingCopy, 'auth'>>;

interface LandingViewProps {
	copy: LandingCopy;
	languages: ReactNode;
	intro: ReactNode;
	initialState: LandingState;
	reader?: LandingReader;
	preview?: boolean;
	live?: boolean;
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
	live = false,
	onAuthRequest,
	onGameRequest,
}: LandingViewProps) {
	const [state, setState] = useState(initialState);
	const [dialog, setDialog] = useState<Dialog | null>(null);
	const [guestNotice, setGuestNotice] = useState(false);
	const [gameNotice, setGameNotice] = useState(false);
	const [authPending, setAuthPending] = useState(false);
	const [logoutPending, setLogoutPending] = useState(false);
	const [logoutError, setLogoutError] = useState(false);
	const checkRequest = useRef<AbortController | null>(null);
	const logoutRequest = useRef(false);
	const nextFocus = useRef<'home' | 'play' | 'guest' | null>(null);
	const primaryRef = useRef<HTMLButtonElement>(null);
	const signInRef = useRef<HTMLButtonElement>(null);
	const accountSummaryRef = useRef<HTMLElement>(null);
	const authHeadingRef = useRef<HTMLDivElement>(null);
	const dialogTitleId = useId();
	const dialogDescriptionId = useId();

	const refreshViewer = useCallback(() => {
		checkRequest.current?.abort();
		const controller = new AbortController();
		checkRequest.current = controller;
		setState({ kind: 'checking-viewer' });
		accountRequest('session', undefined, controller.signal)
			.then((viewer) => {
				if (!controller.signal.aborted)
					setState(viewer ? { kind: 'account', viewer } : { kind: 'guest' });
			})
			.catch(() => {
				if (!controller.signal.aborted) setState({ kind: 'viewer-error' });
			});
	}, []);

	useEffect(() => {
		if (!live) return;
		// Schedule the initial status read after mount so a Strict Mode replay can cancel it.
		const timer = setTimeout(refreshViewer, 0);
		return () => {
			clearTimeout(timer);
			checkRequest.current?.abort();
		};
	}, [live, refreshViewer]);

	useLayoutEffect(() => {
		if (dialog?.kind === 'auth' && dialog.intent === 'play') {
			authHeadingRef.current?.focus();
		}
	}, [dialog]);

	useLayoutEffect(() => {
		if (!dialog && nextFocus.current) {
			const target = {
				home: accountSummaryRef.current,
				play: primaryRef.current,
				guest: signInRef.current,
			}[nextFocus.current];
			target?.focus();
			nextFocus.current = null;
		}
	}, [dialog, state]);

	const checking = state.kind === 'checking-viewer' || state.kind === 'checking-save';
	const failed = state.kind === 'viewer-error' || state.kind === 'save-error';
	const status = {
		'checking-viewer': copy.checkingViewer,
		'checking-save': copy.checkingSave,
		'viewer-error': copy.viewerError,
		'save-error': copy.saveError,
		'guest': '',
		'account': gameNotice ? copy.savesUnavailable : '',
		'empty': '',
		'saved': '',
	}[state.kind];

	function setDialogOpen(open: boolean) {
		if (!open) {
			if (dialog && !dialog.opener.isConnected && nextFocus.current === null) {
				nextFocus.current = 'play';
			}
			setDialog(null);
			setGuestNotice(false);
		}
	}

	function requestAuth(
		mode: AuthRequest['mode'],
		intent: AuthRequest['intent'],
		opener: HTMLButtonElement
	) {
		if (live) setDialog({ kind: 'auth', mode, intent, opener });
		onAuthRequest?.({ mode, intent });
	}

	function authenticated(viewer: AccountViewer, intent: AuthRequest['intent']) {
		checkRequest.current?.abort();
		nextFocus.current = intent;
		setState({ kind: 'account', viewer });
		setGameNotice(intent === 'play');
		setDialogOpen(false);
	}

	async function logout() {
		if (logoutRequest.current) return;
		logoutRequest.current = true;
		setLogoutPending(true);
		setLogoutError(false);
		try {
			await accountRequest('logout');
			nextFocus.current = 'guest';
			setGameNotice(false);
			setState({ kind: 'guest' });
		} catch {
			setLogoutError(true);
		} finally {
			logoutRequest.current = false;
			setLogoutPending(false);
		}
	}

	function requestGame(request: GameRequest) {
		if (onGameRequest) {
			if (request.kind === 'start-guest') setDialogOpen(false);
			onGameRequest(request);
		} else if (request.kind === 'start-guest') {
			setGuestNotice(true);
		} else {
			setGameNotice(true);
		}
	}

	function activatePrimary(event: MouseEvent<HTMLButtonElement>) {
		switch (state.kind) {
			case 'guest':
				setDialog({ kind: 'play', opener: event.currentTarget });
				break;
			case 'account':
				setGameNotice(true);
				break;
			case 'empty':
				requestGame({ kind: 'start' });
				break;
			case 'saved':
				requestGame({ kind: 'continue', saveVersion: state.saveVersion });
				break;
			case 'viewer-error':
				if (live) refreshViewer();
				break;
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
								ref={signInRef}
								text={copy.signIn}
								aria-haspopup={live ? 'dialog' : undefined}
								onClick={(event) => {
									requestAuth('signIn', 'home', event.currentTarget);
								}}
							/>
							<Button
								text={copy.register}
								className={styles.registration}
								aria-haspopup={live ? 'dialog' : undefined}
								onClick={(event) => {
									requestAuth('register', 'home', event.currentTarget);
								}}
							/>
						</div>
					)}
					{state.kind === 'account' && (
						<details className={styles.account}>
							<summary ref={accountSummaryRef}>{copy.account}</summary>
							<p>{state.viewer.email}</p>
							<Button
								text={copy.signOut}
								aria-disabled={logoutPending || undefined}
								onClick={() => {
									logout().catch(() => {
										setLogoutError(true);
									});
								}}
							/>
							{logoutPending && <p role='status'>{copy.auth.signingOut}</p>}
							{logoutError && <p role='alert'>{copy.auth.logoutFailed}</p>}
						</details>
					)}
				</nav>
			</header>

			<main className={styles.main}>
				{preview && <p className={styles.preview}>{copy.preview}</p>}
				{intro}
				<div className={styles.playActions}>
					<Button
						ref={primaryRef}
						className={styles.primary}
						text={copy[primaryLabels[state.kind]]}
						aria-disabled={checking || (failed && !reader && !live) ? true : undefined}
						aria-haspopup={state.kind === 'guest' ? 'dialog' : undefined}
						onClick={activatePrimary}
					/>
					{live && (state.kind === 'viewer-error' || state.kind === 'checking-viewer') && (
						<Button
							text={copy.playAsGuest}
							aria-haspopup='dialog'
							onClick={(event) => {
								setDialog({ kind: 'play', opener: event.currentTarget });
							}}
						/>
					)}
					{state.kind === 'saved' && (
						<Button
							text={copy.newGame}
							aria-haspopup='dialog'
							onClick={(event) => {
								setDialog({
									kind: 'reset',
									saveVersion: state.saveVersion,
									opener: event.currentTarget,
								});
							}}
						/>
					)}
				</div>
				<div
					className={styles.status}
					role='status'
				>
					{status || (gameNotice && state.kind !== 'account' && copy.gameUnavailable)}
				</div>
			</main>

			{dialog && (
				<Modal
					aria-labelledby={dialogTitleId}
					aria-describedby={dialog.kind === 'auth' ? undefined : dialogDescriptionId}
					setIsModalOpened={setDialogOpen}
					returnFocusTo={dialog.opener}
					closeOnBackdropClick={dialog.kind !== 'auth'}
					preventClose={authPending}
					instantClose={dialog.kind === 'auth'}
					classNameContent={styles.modalContent}
					withBackground
				>
					<div className={styles.dialog}>
						<div
							ref={authHeadingRef}
							tabIndex={dialog.kind === 'auth' ? -1 : undefined}
						>
							<Title
								tag='h2'
								align='Left'
								className={styles.dialogTitle}
								id={dialogTitleId}
							>
								{dialogTitle}
							</Title>
						</div>
						{dialog.kind === 'auth' ? (
							<AccountForm
								copy={copy.auth}
								mode={dialog.mode}
								submitLabel={copy[dialog.mode]}
								closeLabel={copy.close}
								onClose={() => {
									setDialogOpen(false);
								}}
								onPending={setAuthPending}
								onAuthenticated={(viewer) => {
									authenticated(viewer, dialog.intent);
								}}
							/>
						) : (
							<>
								<p id={dialogDescriptionId}>
									{dialog.kind === 'play' ? copy.playPrompt : copy.resetPrompt}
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
											{guestNotice && copy.guestUnavailable}
										</div>
									</>
								)}
								<div className={styles.dialogActions}>
									{dialog.kind === 'play' && (live || onAuthRequest) && (
										<>
											<Button
												text={copy.signIn}
												onClick={() => {
													requestAuth('signIn', 'play', dialog.opener);
												}}
											/>
											<Button
												text={copy.register}
												onClick={() => {
													requestAuth('register', 'play', dialog.opener);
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
							</>
						)}
					</div>
				</Modal>
			)}
		</div>
	);
}
