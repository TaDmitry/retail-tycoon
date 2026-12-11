import clsx from 'clsx';
import type { ReactNode, Ref } from 'react';

import styles from './Title.module.scss';

export type HeadingTag = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';

export interface TitleProps {
	children: ReactNode;
	tag?: HeadingTag;
	align?: 'Left' | 'Center' | 'Right';
	className?: string;
	id?: string;
	tabIndex?: number;
	visuallyHidden?: boolean;
	ref?: Ref<HTMLHeadingElement>;
}

export function Title({
	tag = 'h1',
	align = 'Center',
	children,
	className,
	id,
	tabIndex,
	visuallyHidden = false,
	ref,
}: TitleProps) {
	const Tag = tag;

	return (
		<Tag
			ref={ref}
			id={id}
			tabIndex={tabIndex}
			className={clsx(
				styles.root,
				styles[`align${align}`],
				className,
				visuallyHidden && styles.visuallyHidden
			)}
		>
			{children}
		</Tag>
	);
}
