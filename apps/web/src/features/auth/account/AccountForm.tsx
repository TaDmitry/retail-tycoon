'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useId, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import type en from '@/shared/messages/en';
import { Button, Field, Input } from '@/shared/ui';

import styles from './AccountForm.module.scss';
import { accountRequest, AccountRequestError, type AccountViewer } from './api';

type AuthCopy = typeof en.home.auth;

interface AccountFormProps {
	copy: AuthCopy;
	mode: 'signIn' | 'register';
	submitLabel: string;
	closeLabel: string;
	onClose: () => void;
	onAuthenticated: (viewer: AccountViewer) => void;
	onPending: (pending: boolean) => void;
}

export function AccountForm({
	copy,
	mode,
	submitLabel,
	closeLabel,
	onClose,
	onAuthenticated,
	onPending,
}: AccountFormProps) {
	const id = useId();
	const [serverError, setServerError] = useState<string>();
	const request = useRef<AbortController | null>(null);
	useEffect(() => () => request.current?.abort(), []);
	const signup = mode === 'register';
	const schema = z.object({
		email: z.string().trim().max(254, copy.emailInvalid).pipe(z.email(copy.emailInvalid)),
		password: z
			.string()
			.min(signup ? 15 : 1, signup ? copy.passwordLength : copy.passwordRequired)
			.max(128, copy.passwordLength),
	});
	const {
		register,
		handleSubmit,
		formState: { errors, isSubmitting },
	} = useForm({
		resolver: zodResolver(schema),
		defaultValues: { email: '', password: '' },
	});

	async function authenticate(credentials: z.output<typeof schema>) {
		if (request.current) return;
		const controller = new AbortController();
		request.current = controller;
		onPending(true);
		setServerError(undefined);
		try {
			const viewer = await accountRequest(
				signup ? 'register' : 'login',
				credentials,
				controller.signal
			);
			if (controller.signal.aborted) return;
			if (!viewer) throw new Error('Account response missing');
			onAuthenticated(viewer);
		} catch (error) {
			if (controller.signal.aborted) return;
			const status = error instanceof AccountRequestError ? error.status : undefined;
			const message =
				status === 429
					? copy.rateLimited
					: status === 401
						? copy.invalidCredentials
						: status === 409
							? copy.registrationFailed
							: status === 400
								? copy.invalidForm
								: copy.unavailable;
			setServerError(message);
		} finally {
			if (!controller.signal.aborted && request.current === controller) {
				request.current = null;
				onPending(false);
			}
		}
	}

	return (
		<form
			className={styles.form}
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				if (request.current) return;
				handleSubmit(authenticate)(event).catch(() => {
					setServerError(copy.unavailable);
				});
			}}
		>
			<Field
				label={copy.email}
				htmlFor={id + '-email'}
				required
			>
				<Input
					{...register('email')}
					id={id + '-email'}
					type='email'
					autoComplete='username'
					required
					readOnly={isSubmitting}
					maxLength={254}
					error={errors.email?.message}
				/>
			</Field>
			<Field
				label={copy.password}
				htmlFor={id + '-password'}
				required
			>
				<Input
					{...register('password')}
					id={id + '-password'}
					type='password'
					autoComplete={signup ? 'new-password' : 'current-password'}
					required
					readOnly={isSubmitting}
					maxLength={128}
					helperText={signup ? copy.passwordLength : undefined}
					error={errors.password?.message}
					passwordVisibilityToggle={{ showLabel: copy.showPassword, hideLabel: copy.hidePassword }}
				/>
			</Field>
			{serverError && <p role='alert'>{serverError}</p>}
			<div className={styles.actions}>
				<Button
					type='submit'
					text={submitLabel}
					aria-disabled={isSubmitting || undefined}
				/>
				<Button
					text={closeLabel}
					disabled={isSubmitting}
					onClick={onClose}
				/>
			</div>
			<p role='status'>{isSubmitting ? copy.submitting : ''}</p>
		</form>
	);
}
