import clsx from 'clsx';
import type { HTMLAttributes } from 'react';

import styles from './Card.module.scss';

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
	return (
		<div
			className={clsx(styles.card, className)}
			{...props}
		/>
	);
}

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
	return (
		<div
			className={clsx(styles.header, className)}
			{...props}
		/>
	);
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
	return (
		<div
			className={clsx(styles.content, className)}
			{...props}
		/>
	);
}

export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
	return (
		<div
			className={clsx(styles.footer, className)}
			{...props}
		/>
	);
}
