import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { fireEvent, render, screen } from '@/shared/lib/tests/render';

import { Button } from './Button';
import { LinkButton } from './LinkButton';

vi.mock('@/shared/config/i18n/navigation', () => ({ Link: 'a' }));

describe('Button', () => {
	it('uses a safe default type and preserves native disabled behavior', async () => {
		const user = userEvent.setup();
		const handleClick = vi.fn();

		const { rerender } = render(
			<Button
				text='Save'
				onClick={handleClick}
			/>
		);
		const button = screen.getByRole('button', { name: 'Save' });

		expect(button).toHaveAttribute('type', 'button');
		await user.click(button);
		expect(handleClick).toHaveBeenCalledTimes(1);

		rerender(
			<Button
				disabled
				text='Save'
				onClick={handleClick}
			/>
		);
		expect(button).toBeDisabled();
		fireEvent.click(button);
		expect(handleClick).toHaveBeenCalledTimes(1);
	});

	it('gives icon-only buttons an accessible name', () => {
		render(
			<Button
				aria-label='Close'
				icon={<span>decorative icon</span>}
			/>
		);

		expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
	});
});

describe('LinkButton', () => {
	it('renders internal and external links with safe navigation attributes', () => {
		const { rerender } = render(
			<LinkButton
				href='/pricing'
				text='Pricing'
			/>
		);

		expect(screen.getByRole('link', { name: 'Pricing' })).toHaveAttribute('href', '/pricing');

		rerender(
			<LinkButton
				href='https://example.com'
				text='External resource'
			/>
		);
		const externalLink = screen.getByRole('link', { name: 'External resource' });

		expect(externalLink).toHaveAttribute('target', '_blank');
		expect(externalLink).toHaveAttribute('rel', expect.stringContaining('noopener'));
		expect(externalLink).toHaveAttribute('rel', expect.stringContaining('noreferrer'));
	});

	it('removes disabled links from navigation and keyboard order', () => {
		render(
			<LinkButton
				disabled
				href='/pricing'
				text='Pricing'
			/>
		);
		const link = screen.getByRole('link', { name: 'Pricing' });

		expect(link).not.toHaveAttribute('href');
		expect(link).toHaveAttribute('aria-disabled', 'true');
		expect(link).toHaveAttribute('tabindex', '-1');
	});
});
