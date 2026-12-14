import {
	type MouseEvent as ReactMouseEvent,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
} from 'react';

const FOCUSABLE_SELECTOR = [
	'a[href]',
	'button:not([disabled])',
	'input:not([disabled])',
	'select:not([disabled])',
	'textarea:not([disabled])',
	'[tabindex]:not([tabindex="-1"])',
].join(',');

function isVisible(element: HTMLElement) {
	const candidate: Partial<Pick<Element, 'checkVisibility'>> = element;
	return (
		candidate.checkVisibility?.({ visibilityProperty: true }) ??
		getComputedStyle(element).visibility === 'visible'
	);
}

function getFocusableElements(container: HTMLElement) {
	return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
		(element) =>
			element.tabIndex >= 0 &&
			!element.closest('[hidden], [inert], [aria-hidden="true"]') &&
			isVisible(element)
	);
}

export type CloseFn = () => void;

export interface UseModalAccessibilityProps {
	isOpen: boolean;
	isActive: boolean;
	returnFocusTo?: HTMLElement;
	alignElement?: 'start' | 'center';
	onRequestClose?: (fn: CloseFn) => void;
	closeWithAnimation: CloseFn;
}

export function useModalAccessibility({
	isOpen,
	isActive,
	returnFocusTo,
	alignElement = 'center',
	onRequestClose,
	closeWithAnimation,
}: UseModalAccessibilityProps) {
	const contentRef = useRef<HTMLDivElement | null>(null);
	useLayoutEffect(() => {
		const opener = returnFocusTo ?? document.activeElement;

		const previousOverflow = document.body.style.overflow;

		document.body.style.overflow = 'hidden';

		const overlay = contentRef.current?.parentElement;
		const siblings: HTMLElement[] = [];
		for (let node = overlay; node && node !== document.body; node = node.parentElement) {
			for (const element of Array.from(node.parentElement?.children ?? [])) {
				if (element instanceof HTMLElement && element !== node && !element.hasAttribute('inert'))
					siblings.push(element);
			}
		}
		for (const sibling of siblings) sibling.setAttribute('inert', '');

		return () => {
			for (const sibling of siblings) sibling.removeAttribute('inert');
			document.body.style.overflow = previousOverflow;
			if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
		};
	}, [returnFocusTo]);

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
				(activeElement === firstElement ||
					!(activeElement instanceof HTMLElement) ||
					!focusableElements.includes(activeElement))
			) {
				event.preventDefault();
				lastElement.focus();
			} else if (!event.shiftKey && (activeElement === lastElement || focusIsOutsideDialog)) {
				event.preventDefault();
				firstElement.focus();
			}
		};

		if (isActive) {
			document.addEventListener('keydown', onDocumentKeyDown);
		}

		return () => {
			document.removeEventListener('keydown', onDocumentKeyDown);
		};
	}, [alignElement, closeWithAnimation, isActive]);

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
