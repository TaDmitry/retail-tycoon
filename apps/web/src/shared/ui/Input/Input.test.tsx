import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { render, screen } from '@/shared/lib/tests/render';

import { Input } from './Input';

describe('Input', () => {
	it('connects helper and error messages to the native input', () => {
		const { rerender } = render(
			<Input
				aria-label='Email'
				helperText='Use your work email.'
			/>
		);
		const input = screen.getByRole('textbox', { name: 'Email' });
		const helper = screen.getByText('Use your work email.');

		expect(input).toHaveAttribute('aria-describedby', helper.id);
		expect(input).not.toHaveAttribute('aria-invalid');

		rerender(
			<Input
				aria-label='Email'
				aria-describedby='external-description'
				error='Enter a valid email.'
			/>
		);
		const error = screen.getByRole('alert');

		expect(input).toHaveAttribute('aria-invalid', 'true');
		expect(input).toHaveAttribute('aria-describedby', `external-description ${error.id}`);
	});

	it('toggles password visibility with an accessible controlled button', async () => {
		const user = userEvent.setup();

		render(
			<Input
				id='account-password'
				aria-label='Password'
				type='password'
				passwordVisibilityToggle={{
					showLabel: 'Show password',
					hideLabel: 'Hide password',
				}}
			/>
		);
		const input = screen.getByLabelText('Password');
		const showButton = screen.getByRole('button', { name: 'Show password' });

		expect(input).toHaveAttribute('type', 'password');
		expect(showButton).toHaveAttribute('aria-controls', 'account-password');
		expect(showButton).toHaveAttribute('aria-pressed', 'false');

		await user.click(showButton);

		expect(input).toHaveAttribute('type', 'text');
		expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
	});

	it('disables the password visibility control together with the input', () => {
		render(
			<Input
				disabled
				aria-label='Password'
				type='password'
				passwordVisibilityToggle={{
					showLabel: 'Show password',
					hideLabel: 'Hide password',
				}}
			/>
		);

		expect(screen.getByLabelText('Password')).toBeDisabled();
		expect(screen.getByRole('button', { name: 'Show password' })).toBeDisabled();
	});
});
