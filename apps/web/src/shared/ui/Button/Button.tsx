import type { ComponentPropsWithRef } from 'react';

import {
	type ButtonAccessibleProps,
	type ButtonVisualProps,
	getButtonClassName,
	renderButtonContent,
} from './shared';

export type ButtonProps = Omit<ComponentPropsWithRef<'button'>, 'children' | 'className'> &
	ButtonVisualProps &
	ButtonAccessibleProps;

export function Button({
	text,
	icon,
	iconPosition = 'left',
	className,
	disabled = false,
	type = 'button',
	ref,
	...restProps
}: ButtonProps) {
	const classes = getButtonClassName({
		className,
		disabled,
		icon,
		iconPosition,
	});
	const content = renderButtonContent({
		text,
		icon,
		iconPosition,
	});

	return (
		<button
			ref={ref}
			type={type}
			className={classes}
			disabled={disabled}
			{...restProps}
		>
			{content}
		</button>
	);
}
