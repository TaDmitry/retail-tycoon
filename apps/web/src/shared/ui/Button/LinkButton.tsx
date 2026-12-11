import type { AnchorHTMLAttributes, ComponentPropsWithoutRef, Ref } from 'react';

import { Link } from '@/shared/config/i18n/navigation';

import {
	type ButtonAccessibleProps,
	type ButtonVisualProps,
	getButtonClassName,
	renderButtonContent,
} from './shared';

const HTTP_LINK_PATTERN = /^https?:\/\//i;
const EXTERNAL_LINK_PATTERN = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;

type LinkHref = ComponentPropsWithoutRef<typeof Link>['href'];
type LinkTarget = AnchorHTMLAttributes<HTMLAnchorElement>['target'];

function getSafeRel(relValue: string | undefined, targetValue: LinkTarget) {
	if (targetValue !== '_blank') {
		return relValue;
	}

	const relTokens = new Set(relValue?.split(/\s+/).filter(Boolean) ?? []);

	relTokens.add('noopener');
	relTokens.add('noreferrer');

	return [...relTokens].join(' ');
}

export type LinkButtonProps = Omit<
	AnchorHTMLAttributes<HTMLAnchorElement>,
	'children' | 'className' | 'href'
> &
	ButtonVisualProps &
	ButtonAccessibleProps & {
		href: LinkHref;
		locale?: ComponentPropsWithoutRef<typeof Link>['locale'];
		ref?: Ref<HTMLAnchorElement>;
	};

export function LinkButton({
	text,
	icon,
	iconPosition = 'left',
	className,
	disabled = false,
	href,
	locale,
	onClick,
	rel,
	ref,
	target,
	...restProps
}: LinkButtonProps) {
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

	if (disabled) {
		return (
			<a
				{...restProps}
				ref={ref}
				className={classes}
				rel={getSafeRel(rel, target)}
				target={target}
				aria-disabled='true'
				role={restProps.role ?? 'link'}
				tabIndex={-1}
			>
				{content}
			</a>
		);
	}

	if (typeof href === 'string' && (href.startsWith('#') || EXTERNAL_LINK_PATTERN.test(href))) {
		const externalTarget = target ?? (HTTP_LINK_PATTERN.test(href) ? '_blank' : undefined);

		return (
			<a
				ref={ref}
				className={classes}
				href={href}
				target={externalTarget}
				rel={getSafeRel(rel, externalTarget)}
				onClick={onClick}
				{...restProps}
			>
				{content}
			</a>
		);
	}

	return (
		<Link
			href={href}
			locale={locale}
			className={classes}
			ref={ref}
			rel={getSafeRel(rel, target)}
			target={target}
			onClick={onClick}
			{...restProps}
		>
			{content}
		</Link>
	);
}
