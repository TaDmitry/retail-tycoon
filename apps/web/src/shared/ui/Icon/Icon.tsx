import clsx from 'clsx';
import type { ComponentPropsWithRef, FC, SVGProps } from 'react';

import { iconMap, type IconName } from '@/shared/assets/iconMap';

import styles from './Icon.module.scss';

export interface IconProps extends Omit<ComponentPropsWithRef<'svg'>, 'color' | 'style'> {
	icon: IconName | FC<never>;
	size?: string | number;
	title?: string;
	decorative?: boolean;
}

const DEFAULT_ICON_SIZE = 24;

export function Icon({
	size = DEFAULT_ICON_SIZE,
	icon,
	className,
	title,
	decorative = false,
	ref,
	...restProps
}: IconProps) {
	const SvgComponent =
		typeof icon === 'string' ? iconMap[icon] : (icon as FC<SVGProps<SVGSVGElement>>);

	const accessibility = decorative
		? { 'aria-hidden': true }
		: title
			? { 'role': 'img', 'aria-label': title }
			: { role: 'img' };

	const svgProps: SVGProps<SVGSVGElement> = {
		width: size,
		height: size,
		className: clsx(styles.svgIcon, className),
		...accessibility,
		...restProps,
	};

	return (
		<SvgComponent
			ref={ref}
			{...svgProps}
		/>
	);
}
