'use client';

import clsx from 'clsx';
import { type ReactNode, useCallback, useEffect, useReducer, useRef } from 'react';

import { useModalAccessibility } from './hooks/useModalAccessibility';
import styles from './Modal.module.scss';

const CLOSE_ANIMATION_DURATION_MS = 180;

type ModalAccessibleNameProps =
	| { 'aria-label': string; 'aria-labelledby'?: never }
	| { 'aria-label'?: never; 'aria-labelledby': string };

interface ModalBaseProps {
	children?: ReactNode;
	setIsModalOpened: (state: boolean) => void;
	classNameContent?: string;
	withBackground?: boolean;
	closeOnBackdropClick?: boolean;
	preventClose?: boolean;
	instantClose?: boolean;
	returnFocusTo?: HTMLElement;
	text?: string;
	onRequestClose?: (fn: () => void) => void;
}

interface ModalDescriptionProps {
	'aria-describedby'?: string;
}

export type ModalProps = ModalBaseProps & ModalAccessibleNameProps & ModalDescriptionProps;

interface ModalState {
	isOpen: boolean;
	isClosing: boolean;
	bgVisible: boolean;
}

type ModalAction = { type: 'OPEN'; withBackground: boolean } | { type: 'CLOSE' };

const modalReducer = (state: ModalState, action: ModalAction): ModalState => {
	switch (action.type) {
		case 'OPEN':
			return {
				isOpen: true,
				isClosing: false,
				bgVisible: action.withBackground,
			};
		case 'CLOSE':
			return {
				isOpen: false,
				isClosing: true,
				bgVisible: false,
			};
		default:
			return state;
	}
};

export function Modal({
	children,
	text,
	setIsModalOpened,
	classNameContent,
	withBackground = false,
	closeOnBackdropClick = true,
	preventClose = false,
	instantClose = false,
	returnFocusTo,
	onRequestClose,
	'aria-label': ariaLabel,
	'aria-labelledby': ariaLabelledBy,
	'aria-describedby': ariaDescribedBy,
}: ModalProps) {
	const [state, dispatch] = useReducer(modalReducer, {
		isOpen: false,
		isClosing: false,
		bgVisible: false,
	});
	const closeRequestedRef = useRef(false);
	const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const closeWithAnimation = useCallback(() => {
		if (preventClose || closeRequestedRef.current) {
			return;
		}

		closeRequestedRef.current = true;
		if (
			instantClose ||
			(typeof window.matchMedia === 'function' &&
				window.matchMedia('(prefers-reduced-motion: reduce)').matches)
		) {
			setIsModalOpened(false);
			return;
		}
		dispatch({ type: 'CLOSE' });
		closeTimerRef.current = setTimeout(() => {
			setIsModalOpened(false);
		}, CLOSE_ANIMATION_DURATION_MS);
	}, [instantClose, preventClose, setIsModalOpened]);

	const { contentRef, handlers } = useModalAccessibility({
		returnFocusTo,
		onRequestClose,
		closeWithAnimation,
	});

	useEffect(() => {
		const openTimer = setTimeout(() => {
			if (!closeRequestedRef.current) dispatch({ type: 'OPEN', withBackground });
		}, 0);

		return () => {
			clearTimeout(openTimer);
		};
	}, [withBackground]);

	useEffect(() => {
		return () => {
			if (closeTimerRef.current) {
				clearTimeout(closeTimerRef.current);
			}
		};
	}, []);

	return (
		<div
			className={clsx(
				styles.wrapper,
				withBackground && styles.withBackground,
				withBackground && state.bgVisible && styles.bgVisible
			)}
			onMouseDown={(event) => {
				// The backdrop must not take focus away from the dialog, even when it stays open.
				if (event.target === event.currentTarget) event.preventDefault();
			}}
			{...(closeOnBackdropClick ? handlers.overlay : {})}
		>
			<div
				ref={contentRef}
				className={clsx(
					styles.contentWrapper,
					state.isOpen && styles.open,
					state.isClosing && styles.closing,
					classNameContent
				)}
				aria-label={ariaLabel}
				aria-labelledby={ariaLabelledBy}
				aria-describedby={ariaDescribedBy}
				{...handlers.content}
			>
				{text && <p>{text}</p>}
				{children}
			</div>
		</div>
	);
}
