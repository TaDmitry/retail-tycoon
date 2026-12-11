import clsx from 'clsx';
import type { ComponentPropsWithoutRef, ReactNode, Ref } from 'react';

import styles from './Text.module.scss';

export type TextTag = 'p' | 'span' | 'div';

interface TextBaseProps {
	children?: ReactNode;
	className?: string;
	align?: 'Left' | 'Center' | 'Right';
	noWrap?: boolean;
	truncate?: boolean;
}

type TextParagraphProps = Omit<ComponentPropsWithoutRef<'p'>, 'children' | 'className'> &
	TextBaseProps & {
		as?: 'p';
		ref?: Ref<HTMLParagraphElement>;
	};

type TextSpanProps = Omit<ComponentPropsWithoutRef<'span'>, 'children' | 'className'> &
	TextBaseProps & {
		as: 'span';
		ref?: Ref<HTMLSpanElement>;
	};

type TextDivProps = Omit<ComponentPropsWithoutRef<'div'>, 'children' | 'className'> &
	TextBaseProps & {
		as: 'div';
		ref?: Ref<HTMLDivElement>;
	};

export type TextProps = TextParagraphProps | TextSpanProps | TextDivProps;

function getTextClassName({
	align = 'Left',
	className,
	noWrap = false,
	truncate = false,
}: Pick<TextBaseProps, 'align' | 'className' | 'noWrap' | 'truncate'>) {
	return clsx(
		styles[`align${align}`],
		className,
		noWrap && styles.noWrap,
		truncate && styles.truncate
	);
}

function omitElementType<T extends TextProps>({ as: _as, ...elementProps }: T) {
	return elementProps;
}

export function Text(props: TextProps) {
	if (props.as === 'span') {
		const { children, className, align, noWrap, truncate, ref, ...restProps } =
			omitElementType(props);

		return (
			<span
				{...restProps}
				ref={ref}
				className={getTextClassName({ align, className, noWrap, truncate })}
			>
				{children}
			</span>
		);
	}

	if (props.as === 'div') {
		const { children, className, align, noWrap, truncate, ref, ...restProps } =
			omitElementType(props);

		return (
			<div
				{...restProps}
				ref={ref}
				className={getTextClassName({ align, className, noWrap, truncate })}
			>
				{children}
			</div>
		);
	}

	const { children, className, align, noWrap, truncate, ref, ...restProps } =
		omitElementType(props);

	return (
		<p
			{...restProps}
			ref={ref}
			className={getTextClassName({ align, className, noWrap, truncate })}
		>
			{children}
		</p>
	);
}
