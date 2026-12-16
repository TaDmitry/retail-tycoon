'use client';

import clsx from 'clsx';
import {
	type FocusEvent,
	type MouseEvent,
	type PointerEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useEffectEvent,
	useId,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';

import { Icon } from '../Icon/Icon';
import styles from './InfoTooltip.module.scss';

const HOVER_CLOSE_DELAY_MS = 120;

function subscribeToClientEnvironment() {
	return () => {
		// The client/server snapshot changes only during hydration.
	};
}

function getClientSnapshot() {
	return true;
}

function getServerSnapshot() {
	return false;
}

function stopPointerEventPropagation(event: PointerEvent<HTMLElement>) {
	event.stopPropagation();
}

function stopMouseEventPropagation(event: MouseEvent<HTMLElement>) {
	event.stopPropagation();
}

export interface InfoTooltipProps {
	ariaLabel: string;
	content: ReactNode;
	className?: string;
}

export function InfoTooltip({ ariaLabel, content, className }: InfoTooltipProps) {
	const generatedId = useId().replaceAll(':', '');
	const tooltipId = `info-tooltip-${generatedId}`;
	const triggerRef = useRef<HTMLButtonElement | null>(null);
	const tooltipRef = useRef<HTMLDivElement | null>(null);
	const closeTimerRef = useRef<number | undefined>(undefined);
	const ignoreNextFocusRef = useRef(false);
	const isPinnedRef = useRef(false);
	const isMounted = useSyncExternalStore(
		subscribeToClientEnvironment,
		getClientSnapshot,
		getServerSnapshot
	);
	const [portalTarget, setPortalTarget] = useState<Element | null>(null);
	const isOpen = portalTarget !== null;
	const supportsPopover = isMounted && typeof HTMLDivElement.prototype.showPopover === 'function';

	const cancelScheduledClose = useCallback(() => {
		if (closeTimerRef.current === undefined) {
			return;
		}

		window.clearTimeout(closeTimerRef.current);
		closeTimerRef.current = undefined;
	}, []);

	const closeTooltip = useCallback(() => {
		cancelScheduledClose();
		isPinnedRef.current = false;
		setPortalTarget(null);
	}, [cancelScheduledClose]);
	const closeTooltipFromEffect = useEffectEvent(closeTooltip);

	const openTooltip = useCallback(() => {
		cancelScheduledClose();
		setPortalTarget(
			triggerRef.current?.closest('[role="dialog"][aria-modal="true"]') ?? document.body
		);
	}, [cancelScheduledClose]);

	const scheduleClose = useCallback(() => {
		cancelScheduledClose();
		closeTimerRef.current = window.setTimeout(() => {
			closeTimerRef.current = undefined;
			setPortalTarget(null);
		}, HOVER_CLOSE_DELAY_MS);
	}, [cancelScheduledClose]);

	useEffect(() => {
		return cancelScheduledClose;
	}, [cancelScheduledClose]);

	useEffect(() => {
		if (!isOpen) {
			return () => {
				// No document listeners are registered while the tooltip is closed.
			};
		}

		const handleDocumentPointerDown = (event: globalThis.PointerEvent) => {
			const eventTarget = event.target;

			if (!(eventTarget instanceof Node)) {
				return;
			}

			if (triggerRef.current?.contains(eventTarget) || tooltipRef.current?.contains(eventTarget)) {
				return;
			}

			closeTooltipFromEffect();
		};
		const handleDocumentKeyDown = (event: KeyboardEvent) => {
			if (event.key !== 'Escape') {
				return;
			}

			// Dismiss this overlay before a containing dialog handles the same Escape.
			event.preventDefault();
			event.stopPropagation();
			closeTooltipFromEffect();

			if (tooltipRef.current?.contains(document.activeElement)) {
				ignoreNextFocusRef.current = true;
				triggerRef.current?.focus({ preventScroll: true });
			}
		};

		document.addEventListener('pointerdown', handleDocumentPointerDown);
		document.addEventListener('keydown', handleDocumentKeyDown, true);

		return () => {
			document.removeEventListener('pointerdown', handleDocumentPointerDown);
			document.removeEventListener('keydown', handleDocumentKeyDown, true);
		};
	}, [isOpen]);

	useEffect(() => {
		const tooltip = tooltipRef.current;

		if (!isOpen || !supportsPopover || !tooltip) {
			return;
		}

		tooltip.showPopover({ source: triggerRef.current ?? undefined });
	}, [isOpen, supportsPopover]);

	const handleTriggerClick = (event: MouseEvent<HTMLButtonElement>) => {
		event.preventDefault();
		event.stopPropagation();
		cancelScheduledClose();

		if (isPinnedRef.current) {
			isPinnedRef.current = false;
			setPortalTarget(null);

			return;
		}

		isPinnedRef.current = true;
		openTooltip();
	};

	const handleTriggerFocus = () => {
		if (ignoreNextFocusRef.current) {
			ignoreNextFocusRef.current = false;

			return;
		}

		openTooltip();
	};

	const handleTriggerBlur = (event: FocusEvent<HTMLButtonElement>) => {
		const nextTarget = event.relatedTarget;

		if (nextTarget instanceof Node && tooltipRef.current?.contains(nextTarget)) {
			return;
		}

		closeTooltip();
	};

	const handleTriggerMouseLeave = () => {
		if (!isPinnedRef.current) {
			scheduleClose();
		}
	};

	const handleTooltipMouseLeave = () => {
		if (!isPinnedRef.current) {
			scheduleClose();
		}
	};

	const tooltip =
		isMounted && portalTarget
			? createPortal(
					<div
						ref={tooltipRef}
						id={tooltipId}
						role='tooltip'
						popover={supportsPopover ? 'manual' : undefined}
						className={styles.tooltip}
						onMouseEnter={cancelScheduledClose}
						onMouseLeave={handleTooltipMouseLeave}
						onPointerDown={stopPointerEventPropagation}
						onClick={stopMouseEventPropagation}
					>
						{content}
					</div>,
					portalTarget
				)
			: null;

	return (
		<>
			<button
				ref={triggerRef}
				type='button'
				className={clsx(styles.trigger, className)}
				aria-label={ariaLabel}
				aria-controls={isOpen ? tooltipId : undefined}
				aria-describedby={isOpen ? tooltipId : undefined}
				aria-expanded={isOpen}
				onMouseEnter={openTooltip}
				onMouseLeave={handleTriggerMouseLeave}
				onFocus={handleTriggerFocus}
				onBlur={handleTriggerBlur}
				onPointerDown={stopPointerEventPropagation}
				onClick={handleTriggerClick}
			>
				<Icon
					icon='InfoCircle'
					size={20}
					decorative
				/>
			</button>
			{tooltip}
		</>
	);
}
