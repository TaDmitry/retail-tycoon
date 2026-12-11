'use client';

import clsx from 'clsx';
import type { ComponentPropsWithRef, ReactNode } from 'react';
import { useId, useState } from 'react';

import { Icon } from '../Icon/Icon';
import styles from './Input.module.scss';

export interface PasswordVisibilityToggleProps {
	showLabel: string;
	hideLabel: string;
}

export interface InputProps extends ComponentPropsWithRef<'input'> {
	hasError?: boolean;
	error?: string;
	helperText?: string;
	wrapperClassName?: string;
	startAdornment?: ReactNode;
	endAdornment?: ReactNode;
	passwordVisibilityToggle?: PasswordVisibilityToggleProps;
	errorId?: string;
	helperTextId?: string;
}

interface PasswordVisibilityButtonProps {
	inputId: string;
	isVisible: boolean;
	disabled: boolean;
	labels: PasswordVisibilityToggleProps;
	onToggle: () => void;
}

interface InputMessageProps {
	error?: string;
	helperText?: string;
	errorId?: string;
	helperTextId?: string;
}

type ResolveInputStateProps = Pick<
	InputProps,
	| 'aria-describedby'
	| 'aria-invalid'
	| 'error'
	| 'errorId'
	| 'hasError'
	| 'helperText'
	| 'helperTextId'
	| 'id'
	| 'passwordVisibilityToggle'
	| 'suppressHydrationWarning'
	| 'type'
> & {
	generatedId: string;
	isPasswordVisible: boolean;
};

function resolveInputState({
	'aria-describedby': ariaDescribedBy,
	'aria-invalid': ariaInvalid,
	error,
	errorId,
	generatedId,
	hasError,
	helperText,
	helperTextId,
	id,
	isPasswordVisible,
	passwordVisibilityToggle,
	suppressHydrationWarning,
	type,
}: ResolveInputStateProps) {
	const inputId = id ?? `input-${generatedId}`;
	const isInvalid =
		hasError === true || Boolean(error) || ariaInvalid === true || ariaInvalid === 'true';
	const resolvedErrorId = error ? (errorId ?? `${inputId}-error`) : undefined;
	const resolvedHelperTextId =
		!error && helperText ? (helperTextId ?? `${inputId}-helper`) : undefined;
	const describedBy = [ariaDescribedBy, resolvedErrorId ?? resolvedHelperTextId]
		.filter(Boolean)
		.join(' ');
	const shouldSuppressHydrationWarning = suppressHydrationWarning ?? type === 'password';
	const visibilityToggle = type === 'password' ? passwordVisibilityToggle : undefined;
	const resolvedType = visibilityToggle && isPasswordVisible ? 'text' : type;

	return {
		describedBy,
		inputId,
		isInvalid,
		resolvedErrorId,
		resolvedHelperTextId,
		resolvedType,
		shouldSuppressHydrationWarning,
		visibilityToggle,
	};
}

function PasswordVisibilityButton({
	inputId,
	isVisible,
	disabled,
	labels,
	onToggle,
}: PasswordVisibilityButtonProps) {
	const label = isVisible ? labels.hideLabel : labels.showLabel;

	return (
		<button
			type='button'
			className={styles.visibilityToggle}
			disabled={disabled}
			aria-label={label}
			aria-controls={inputId}
			aria-pressed={isVisible}
			onClick={onToggle}
		>
			<Icon
				icon={isVisible ? 'EyeOffOutline' : 'EyeOutline'}
				size={20}
				decorative
			/>
		</button>
	);
}

function InputMessage({ error, helperText, errorId, helperTextId }: InputMessageProps) {
	if (error) {
		return (
			<p
				id={errorId}
				className={clsx(styles.message, styles.errorText)}
				role='alert'
			>
				{error}
			</p>
		);
	}

	if (helperText) {
		return (
			<p
				id={helperTextId}
				className={clsx(styles.message, styles.helperText)}
			>
				{helperText}
			</p>
		);
	}

	return null;
}

export function Input({
	className,
	hasError = false,
	error,
	helperText,
	wrapperClassName,
	startAdornment,
	endAdornment,
	passwordVisibilityToggle,
	errorId,
	helperTextId,
	id,
	disabled = false,
	type,
	suppressHydrationWarning,
	'aria-describedby': ariaDescribedBy,
	'aria-invalid': ariaInvalid,
	ref,
	...props
}: InputProps) {
	const [isPasswordVisible, setIsPasswordVisible] = useState(false);
	const generatedId = useId();
	const {
		describedBy,
		inputId,
		isInvalid,
		resolvedErrorId,
		resolvedHelperTextId,
		resolvedType,
		shouldSuppressHydrationWarning,
		visibilityToggle,
	} = resolveInputState({
		'aria-describedby': ariaDescribedBy,
		'aria-invalid': ariaInvalid,
		error,
		errorId,
		generatedId,
		hasError,
		helperText,
		helperTextId,
		id,
		isPasswordVisible,
		passwordVisibilityToggle,
		suppressHydrationWarning,
		type,
	});
	const togglePasswordVisibility = () => {
		setIsPasswordVisible((currentValue) => !currentValue);
	};

	return (
		<div className={clsx(styles.root, wrapperClassName)}>
			<div
				className={clsx(
					styles.control,
					isInvalid && styles.controlInvalid,
					disabled && styles.disabled
				)}
			>
				{startAdornment ? (
					<div className={clsx(styles.adornment, styles.startAdornment)}>{startAdornment}</div>
				) : null}
				<input
					id={inputId}
					ref={ref}
					disabled={disabled}
					className={clsx(styles.input, className)}
					aria-invalid={isInvalid || undefined}
					aria-describedby={describedBy || undefined}
					type={resolvedType}
					suppressHydrationWarning={shouldSuppressHydrationWarning || undefined}
					{...props}
				/>
				{endAdornment ? (
					<div className={clsx(styles.adornment, styles.endAdornment)}>{endAdornment}</div>
				) : null}
				{visibilityToggle ? (
					<PasswordVisibilityButton
						inputId={inputId}
						isVisible={isPasswordVisible}
						disabled={disabled}
						labels={visibilityToggle}
						onToggle={togglePasswordVisibility}
					/>
				) : null}
			</div>
			<InputMessage
				error={error}
				helperText={helperText}
				errorId={resolvedErrorId}
				helperTextId={resolvedHelperTextId}
			/>
		</div>
	);
}
