import { type MouseEvent as ReactMouseEvent, useCallback, useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR = [
	'a[href]',
	'button:not([disabled])',
	'input:not([disabled])',
	'select:not([disabled])',
	'textarea:not([disabled])',
	'[tabindex]:not([tabindex="-1"])',
].join(',');

function getFocusableElements(container: HTMLElement) {
	return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
		(element) =>
			element.tabIndex >= 0 && !element.closest('[hidden], [inert], [aria-hidden="true"]')
	);
}

export type CloseFn = () => void;

export interface UseModalAccessibilityProps {
	isOpen: boolean;
	alignElement?: 'start' | 'center';
	onRequestClose?: (fn: CloseFn) => void;
	closeWithAnimation: CloseFn;
}

export function useModalAccessibility({
	isOpen,
	alignElement = 'center',
	onRequestClose,
	closeWithAnimation,
}: UseModalAccessibilityProps) {
	const contentRef = useRef<HTMLDivElement | null>(null);
	const openerRef = useRef<HTMLElement | null>(null);

	useEffect(() => {
		const { activeElement } = document;

		if (activeElement instanceof HTMLElement) {
			openerRef.current = activeElement;
		}

		const previousOverflow = document.body.style.overflow;

		document.body.style.overflow = 'hidden';

		return () => {
			document.body.style.overflow = previousOverflow;

			if (openerRef.current?.isConnected) {
				openerRef.current.focus();
			}
		};
	}, []);

	useEffect(() => {
		if (onRequestClose) {
			onRequestClose(closeWithAnimation);
		}
	}, [onRequestClose, closeWithAnimation]);

	useEffect(() => {
		if (isOpen && contentRef.current) {
			contentRef.current.focus();
		}
	}, [isOpen]);

	useEffect(() => {
		const onDocumentKeyDown = (event: KeyboardEvent) => {
			if (event.key === 'Escape') {
				if (alignElement !== 'start') {
					event.preventDefault();
					closeWithAnimation();
				}

				return;
			}

			const content = contentRef.current;

			if (!content || event.key !== 'Tab') {
				return;
			}

			const focusableElements = getFocusableElements(content);

			const [firstElement] = focusableElements;
			if (!firstElement) {
				event.preventDefault();
				content.focus();

				return;
			}

			const lastElement = focusableElements.at(-1) ?? firstElement;
			const { activeElement } = document;
			const focusIsOutsideDialog =
				activeElement instanceof Node && !content.contains(activeElement);

			if (
				event.shiftKey &&
				(activeElement === content || activeElement === firstElement || focusIsOutsideDialog)
			) {
				event.preventDefault();
				lastElement.focus();
			} else if (!event.shiftKey && (activeElement === lastElement || focusIsOutsideDialog)) {
				event.preventDefault();
				firstElement.focus();
			}
		};

		if (isOpen) {
			document.addEventListener('keydown', onDocumentKeyDown);
		}

		return () => {
			document.removeEventListener('keydown', onDocumentKeyDown);
		};
	}, [alignElement, closeWithAnimation, isOpen]);

	const handleOverlayClick = useCallback(
		(event: ReactMouseEvent<HTMLDivElement>) => {
			if (alignElement !== 'start' && event.target === event.currentTarget) {
				closeWithAnimation();
			}
		},
		[alignElement, closeWithAnimation]
	);
	const stopPropagation = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
		event.stopPropagation();
	}, []);

	return {
		contentRef,
		handlers: {
			overlay: {
				onClick: handleOverlayClick,
			},
			content: {
				'role': 'dialog' as const,
				'aria-modal': 'true' as const,
				'tabIndex': -1,
				'onClick': stopPropagation,
			},
		},
	};
}
