'use client';

import clsx from 'clsx';
import type { ReactElement } from 'react';
import { useEffect, useReducer, useRef } from 'react';

import type { IconName } from '../../assets/iconMap';
import { Icon } from '../Icon/Icon';
import styles from './Notification.module.scss';

const AUTO_CLOSE_DELAY_MS = 1000;
const CLOSE_ANIMATION_DURATION_MS = 300;

export type NotificationTone = 'success' | 'info' | 'warning' | 'error';

const DEFAULT_ICON_BY_TONE = {
	success: 'Checkmark',
	info: 'SparklesOutline',
	warning: 'FlashOutline',
	error: 'CloseOutline',
} satisfies Record<NotificationTone, IconName>;

export interface NotificationProps {
	text: string;
	onClose: () => void;
	duration?: number;
	className?: string;
	tone?: NotificationTone;
	icon?: ReactElement;
}

type NotificationState = 'mounting' | 'open' | 'closing' | 'closed';

type NotificationAction = { type: 'OPEN' } | { type: 'START_CLOSE' } | { type: 'FINISH_CLOSE' };

const notificationReducer = (
	state: NotificationState,
	action: NotificationAction
): NotificationState => {
	switch (action.type) {
		case 'OPEN':
			return state === 'mounting' ? 'open' : state;
		case 'START_CLOSE':
			return state === 'open' ? 'closing' : state;
		case 'FINISH_CLOSE':
			return 'closed';
		default:
			return state;
	}
};

export const Notification = ({
	text,
	onClose,
	duration = AUTO_CLOSE_DELAY_MS,
	className,
	tone = 'success',
	icon,
}: NotificationProps) => {
	const [state, dispatch] = useReducer(notificationReducer, 'mounting');
	const onCloseRef = useRef(onClose);
	const defaultIcon = DEFAULT_ICON_BY_TONE[tone];

	useEffect(() => {
		onCloseRef.current = onClose;
	}, [onClose]);

	useEffect(() => {
		const animationFrameId = window.requestAnimationFrame(() => {
			dispatch({ type: 'OPEN' });
		});

		return () => {
			window.cancelAnimationFrame(animationFrameId);
		};
	}, []);

	useEffect(() => {
		if (state !== 'open') return;
		const timer = setTimeout(() => {
			dispatch({ type: 'START_CLOSE' });
		}, duration);

		return () => {
			clearTimeout(timer);
		};
	}, [duration, state]);

	useEffect(() => {
		if (state !== 'closing') return;
		const reduceMotion =
			typeof window.matchMedia === 'function' &&
			window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		const timer = setTimeout(
			() => {
				dispatch({ type: 'FINISH_CLOSE' });
				onCloseRef.current();
			},
			reduceMotion ? 0 : CLOSE_ANIMATION_DURATION_MS
		);

		return () => {
			clearTimeout(timer);
		};
	}, [state]);

	if (state === 'closed') {
		return null;
	}

	return (
		<div
			className={clsx(
				styles.notification,
				styles[tone],
				className,
				(state === 'open' || state === 'closing') && styles.open,
				state === 'closing' && styles.closing
			)}
			role={tone === 'error' ? 'alert' : 'status'}
			aria-live={tone === 'error' ? 'assertive' : 'polite'}
			aria-atomic='true'
		>
			<span
				className={styles.icon}
				aria-hidden='true'
			>
				{icon ?? (
					<Icon
						icon={defaultIcon}
						size={18}
						decorative
					/>
				)}
			</span>
			<p className={styles.text}>{text}</p>
		</div>
	);
};
