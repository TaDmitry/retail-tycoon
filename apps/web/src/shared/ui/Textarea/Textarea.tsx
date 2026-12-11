import clsx from 'clsx';
import type { ComponentPropsWithRef } from 'react';

import styles from './Textarea.module.scss';

export interface TextareaProps extends ComponentPropsWithRef<'textarea'> {
	hasError?: boolean;
}

export function Textarea({ className, hasError = false, ref, ...props }: TextareaProps) {
	return (
		<textarea
			ref={ref}
			className={clsx(styles.textarea, hasError && styles.error, className)}
			{...props}
		/>
	);
}
