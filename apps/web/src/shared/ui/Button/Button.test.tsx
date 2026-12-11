import '@testing-library/jest-dom/vitest';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { Button } from './Button';

afterEach(cleanup);

it('renders an accessible button that does not submit a form by default', () => {
	render(<Button text='Continue' />);
	expect(screen.getByRole('button', { name: 'Continue' })).toHaveAttribute('type', 'button');
});

it('honors its disabled state and accessible label', () => {
	render(
		<Button
			aria-label='Continue'
			disabled
		/>
	);
	expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
});
