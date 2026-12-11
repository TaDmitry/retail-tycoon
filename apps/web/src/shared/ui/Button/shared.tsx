import clsx from 'clsx';
import type { ReactElement } from 'react';

import styles from './Button.module.scss';

export type IconPosition = 'left' | 'right';

export type ButtonAccessibleProps =
	{ 'text': string; 'aria-label'?: string } | { 'text'?: undefined; 'aria-label': string };

export interface ButtonVisualProps {
	text?: string;
	icon?: ReactElement;
	iconPosition?: IconPosition;
	className?: string;
	disabled?: boolean;
}

export function getButtonClassName({
	className,
	disabled = false,
	icon,
	iconPosition = 'left',
}: ButtonVisualProps) {
	return clsx(
		styles.button,
		className,
		disabled && styles.disabled,
		icon && styles.hasIcon,
		iconPosition === 'right' && styles.iconRight
	);
}

export function renderButtonContent({
	text,
	icon,
	iconPosition = 'left',
}: Pick<ButtonVisualProps, 'text' | 'icon' | 'iconPosition'>) {
	const iconNode = icon ? (
		<span
			className={styles.icon}
			aria-hidden='true'
		>
			{icon}
		</span>
	) : null;
	const labelNode = text ? <span className={styles.label}>{text}</span> : null;

	return iconPosition === 'left' ? (
		<>
			{iconNode}
			{labelNode}
		</>
	) : (
		<>
			{labelNode}
			{iconNode}
		</>
	);
}
