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
import { StoreScene } from '@/features/game/scene';
import { accountGame } from '@/features/game/session';
import type en from '@/shared/messages/en';
import { Button, Modal, Title } from '@/shared/ui';

import { GuestActions } from './GuestActions';
import styles from './Landing.module.scss';
import {
	type AuthRequest,
	checkLanding,
	type GameRequest,
	type LandingReader,
	type LandingState,
} from './model';
import { sessionReader } from './reader';

export type LandingCopy = typeof en.home;

type Dialog = (
	{ kind: 'play' } | ({ kind: 'auth' } & AuthRequest) | { kind: 'reset'; saveVersion: string }
) & { opener: HTMLButtonElement };

const primaryLabels = {
	'guest': 'play',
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
	live = false,
	onAuthRequest,
	onGameRequest,
}: LandingViewProps) {
	const [state, setState] = useState(initialState);
	const [dialog, setDialog] = useState<Dialog | null>(null);
	const [viewer, setViewer] = useState<AccountViewer | null>(null);
	const [gamePending, setGamePending] = useState(false);
	const [authPending, setAuthPending] = useState(false);
	const [logoutPending, setLogoutPending] = useState(false);
	const [logoutError, setLogoutError] = useState(false);
	const checkRequest = useRef<AbortController | null>(null);
	const logoutRequest = useRef<AbortController | null>(null);
	const gameRequest = useRef<AbortController | null>(null);
	const nextFocus = useRef<'home' | 'play' | 'guest' | null>(null);
	const primaryRef = useRef<HTMLButtonElement>(null);
	const signInRef = useRef<HTMLButtonElement>(null);
	const accountSummaryRef = useRef<HTMLElement>(null);
	const authHeadingRef = useRef<HTMLDivElement>(null);
	const dialogTitleId = useId();
	const dialogDescriptionId = useId();

	const refreshViewer = useCallback(
		(known?: AccountViewer) => {
			checkRequest.current?.abort();
			const controller = new AbortController();
			checkRequest.current = controller;
			const { signal } = controller;
			checkLanding(
				reader ?? sessionReader(signal, setViewer, known),
				(next) => {
					if (!signal.aborted) setState(next);
				},
				signal
			).catch(() => {
				if (!signal.aborted) setState({ kind: 'viewer-error' });
			});
		},
		[reader]
	);

	useEffect(() => {
		if (!live) return;
		// Schedule the initial status read after mount so a Strict Mode replay can cancel it.
		const timer = setTimeout(() => {
			refreshViewer();
		}, 0);
		function cancelActions() {
			gameRequest.current?.abort();
			gameRequest.current = null;
			logoutRequest.current?.abort();
			logoutRequest.current = null;
		}
		function restore(event: PageTransitionEvent) {
			if (!event.persisted) return;
			clearTimeout(timer);
			cancelActions();
			// Returning from play restores the same document, including its navigation latch.
			nextFocus.current = null;
			setDialog(null);
			setGamePending(false);
			setAuthPending(false);
			setLogoutPending(false);
			setLogoutError(false);
			setViewer(null);
			refreshViewer();
		}
		window.addEventListener('pageshow', restore);
		return () => {
			clearTimeout(timer);
			window.removeEventListener('pageshow', restore);
			checkRequest.current?.abort();
			cancelActions();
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
		'empty': '',
		'saved': '',
	}[state.kind];

	function setDialogOpen(open: boolean) {
		if (!open) {
			if (dialog && !dialog.opener.isConnected && nextFocus.current === null) {
				nextFocus.current = 'play';
			}
			setDialog(null);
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
		setViewer(viewer);
		refreshViewer(viewer);
		setDialogOpen(false);
	}

	async function logout() {
		if (logoutRequest.current || gameRequest.current) return;
		const controller = new AbortController();
		logoutRequest.current = controller;
		setLogoutPending(true);
		setLogoutError(false);
		try {
			await accountRequest('logout', undefined, controller.signal);
			if (controller.signal.aborted) return;
			nextFocus.current = 'guest';
			checkRequest.current?.abort();
			setViewer(null);
			setState({ kind: 'guest' });
		} catch {
			if (!controller.signal.aborted) setLogoutError(true);
		} finally {
			if (logoutRequest.current === controller) {
				logoutRequest.current = null;
				setLogoutPending(false);
			}
		}
	}

	function requestGame(request: GameRequest) {
		if (onGameRequest) {
			if (request.kind === 'start-guest') setDialogOpen(false);
			onGameRequest(request);
			return;
		}
		if (gameRequest.current || logoutRequest.current || request.kind === 'start-guest') return;
		if (
			request.kind === 'start'
				? state.kind !== 'empty'
				: state.kind !== 'saved' || request.saveVersion !== state.saveVersion
		)
			return;
		const controller = new AbortController();
		gameRequest.current = controller;
		setGamePending(true);
		accountGame(request, controller.signal)
			.then(() => {
				if (gameRequest.current === controller) window.location.assign('?game=account');
			})
			.catch(() => {
				if (gameRequest.current !== controller) return;
				gameRequest.current = null;
				setGamePending(false);
				setState({ kind: 'save-error' });
			});
	}

	function activatePrimary(event: MouseEvent<HTMLButtonElement>) {
		if (checking || gameRequest.current || logoutRequest.current || (failed && !reader && !live))
			return;
		switch (state.kind) {
			case 'guest':
				setDialog({ kind: 'play', opener: event.currentTarget });
				break;
			case 'empty':
				requestGame({ kind: 'start' });
				break;
			case 'saved':
				requestGame({ kind: 'continue', saveVersion: state.saveVersion });
				break;
			case 'viewer-error':
			case 'save-error':
				refreshViewer();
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
				<p className={styles.brand}>
					<span aria-hidden='true'>RT</span>
					{copy.brand.street}
				</p>
				<nav
					aria-label={copy.navigation}
					className={styles.navigation}
				>
					{languages}
					<div className={styles.viewerSlot}>
						{!viewer && (state.kind === 'guest' || state.kind === 'viewer-error') && (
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
						{viewer && (
							<details className={styles.account}>
								<summary ref={accountSummaryRef}>{copy.account}</summary>
								<p>{viewer.email}</p>
								<Button
									text={copy.signOut}
									aria-disabled={logoutPending || gamePending || undefined}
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
					</div>
				</nav>
			</header>

			<main className={styles.main}>
				<div className={styles.heroCopy}>
					{intro}
					<div className={styles.playActions}>
						<Button
							ref={primaryRef}
							className={styles.primary}
							text={gamePending ? copy.wait : copy[primaryLabels[state.kind]]}
							aria-disabled={
								gamePending || logoutPending || checking || (failed && !reader && !live)
									? true
									: undefined
							}
							aria-haspopup={state.kind === 'guest' ? 'dialog' : undefined}
							onClick={activatePrimary}
						/>
						<div className={styles.actionSupport}>
							<div
								className={styles.status}
								role='status'
							>
								{gamePending ? copy.wait : status}
							</div>
							{live && state.kind === 'viewer-error' && (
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
									disabled={gamePending || logoutPending}
									aria-haspopup='dialog'
									onClick={(event) => {
										if (gameRequest.current || logoutRequest.current) return;
										setDialog({
											kind: 'reset',
											saveVersion: state.saveVersion,
											opener: event.currentTarget,
										});
									}}
								/>
							)}
						</div>
					</div>
				</div>
				<figure className={styles.poster}>
					<StoreScene
						stage='kiosk'
						shops={[{ id: 1, stocked: 7, customers: 3 }]}
					/>
					<figcaption>{copy.brand.caption}</figcaption>
				</figure>
			</main>
			<ol
				className={styles.journey}
				aria-label={copy.brand.journey}
			>
				{(['kiosk', 'store', 'chain'] as const).map((stage, index) => (
					<li key={stage}>
						<span aria-hidden='true'>{String(index + 1).padStart(2, '0')}</span>
						<strong>{copy.game[stage]}</strong>
						<p>{copy.brand[stage]}</p>
					</li>
				))}
			</ol>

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
									<GuestActions
										copy={copy}
										onStart={
											onGameRequest
												? () => {
														requestGame({ kind: 'start-guest' });
													}
												: undefined
										}
									/>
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
