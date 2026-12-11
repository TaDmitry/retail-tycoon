import clsx from 'clsx';
import type { HTMLAttributes, ReactNode } from 'react';

import styles from './Field.module.scss';

interface FieldProps extends HTMLAttributes<HTMLDivElement> {
	label?: string;
	htmlFor?: string;
	hint?: string;
	hintId?: string;
	error?: string;
	errorId?: string;
	required?: boolean;
	children: ReactNode;
}

export function Field({
	label,
	htmlFor,
	hint,
	hintId,
	error,
	errorId,
	required = false,
	children,
	className,
	...props
}: FieldProps) {
	return (
		<div
			className={clsx(styles.field, className)}
			{...props}
		>
			{label ? (
				<label
					className={styles.label}
					htmlFor={htmlFor}
				>
					{label}
					{required ? (
						<span
							className={styles.required}
							aria-hidden='true'
						>
							*
						</span>
					) : null}
				</label>
			) : null}
			{children}
			{error ? (
				<p
					id={errorId}
					className={styles.error}
					role='alert'
				>
					{error}
				</p>
			) : hint ? (
				<p
					id={hintId}
					className={styles.hint}
				>
					{hint}
				</p>
			) : null}
		</div>
	);
}
