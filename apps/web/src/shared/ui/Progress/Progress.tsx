import clsx from 'clsx';
import type { ComponentPropsWithoutRef } from 'react';

import styles from './Progress.module.scss';

const MIN_PROGRESS = 0;
const PERCENT_SCALE = 100;

interface ProgressProps extends Omit<
	ComponentPropsWithoutRef<'progress'>,
	'className' | 'max' | 'value'
> {
	value: number;
	max?: number;
	className?: string;
}

export function Progress({ value, max = PERCENT_SCALE, className, ...props }: ProgressProps) {
	const normalizedValue = Math.min(Math.max(value, MIN_PROGRESS), max);

	return (
		<progress
			className={clsx(styles.track, className)}
			max={max}
			value={normalizedValue}
			{...props}
		/>
	);
}
