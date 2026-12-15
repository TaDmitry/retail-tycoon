import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { act, fireEvent, render, screen, waitFor } from '@/shared/lib/tests/render';

import { Modal } from './Modal';

describe('Modal', () => {
	it('keeps focus on a dialog action selected during the entrance animation', async () => {
		vi.useFakeTimers();
		try {
			render(
				<Modal
					aria-label='Confirm action'
					setIsModalOpened={vi.fn()}
				>
					<button type='button'>Confirm</button>
				</Modal>
			);
			const action = screen.getByRole('button', { name: 'Confirm' });
			action.focus();
			expect(action).toHaveFocus();

			await act(async () => {
				await vi.runOnlyPendingTimersAsync();
			});

			expect(action).toHaveFocus();
		} finally {
			vi.useRealTimers();
		}
	});

	it('traps focus, closes once on Escape, locks scroll, and restores the opener on unmount', async () => {
		const user = userEvent.setup();
		const setIsModalOpened = vi.fn();
		const opener = document.createElement('button');

		opener.textContent = 'Open dialog';
		document.body.append(opener);
		document.body.style.overflow = 'clip';
		opener.focus();

		const { unmount } = render(
			<Modal
				aria-label='Account deletion'
				setIsModalOpened={setIsModalOpened}
			>
				<button type='button'>First action</button>
				<input aria-label='Last field' />
			</Modal>
		);
		const dialog = screen.getByRole('dialog', { name: 'Account deletion' });

		await waitFor(() => {
			expect(dialog).toHaveFocus();
		});
		expect(dialog).toHaveAttribute('aria-modal', 'true');
		expect(opener).toHaveAttribute('inert');
		expect(document.body).toHaveStyle({ overflow: 'hidden' });

		await user.tab();
		expect(screen.getByRole('button', { name: 'First action' })).toHaveFocus();
		await user.tab();
		expect(screen.getByRole('textbox', { name: 'Last field' })).toHaveFocus();
		await user.tab();
		expect(screen.getByRole('button', { name: 'First action' })).toHaveFocus();
		await user.tab({ shift: true });
		expect(screen.getByRole('textbox', { name: 'Last field' })).toHaveFocus();

		await user.keyboard('{Escape}{Escape}');
		await waitFor(() => {
			expect(setIsModalOpened).toHaveBeenCalledTimes(1);
		});
		expect(setIsModalOpened).toHaveBeenCalledWith(false);

		unmount();

		expect(document.body).toHaveStyle({ overflow: 'clip' });
		expect(opener).not.toHaveAttribute('inert');
		expect(opener).toHaveFocus();
		opener.remove();
		document.body.style.overflow = '';
	});

	it('ignores backdrop clicks without disabling Escape and blocks both during submission', async () => {
		const user = userEvent.setup();
		const close = vi.fn();
		const view = (pending: boolean) => (
			<Modal
				aria-label='Sign in'
				closeOnBackdropClick={false}
				instantClose
				preventClose={pending}
				setIsModalOpened={close}
			/>
		);
		const { rerender } = render(view(true));
		const dialog = screen.getByRole('dialog');
		await waitFor(() => {
			expect(dialog).toHaveFocus();
		});
		// eslint-disable-next-line testing-library/no-node-access
		const overlay = dialog.parentElement;
		if (!overlay) throw new Error('Missing backdrop');
		fireEvent.click(overlay);
		await user.keyboard('{Escape}');
		expect(close).not.toHaveBeenCalled();
		rerender(view(false));
		fireEvent.click(overlay);
		expect(close).not.toHaveBeenCalled();
		await user.keyboard('{Escape}');
		expect(close).toHaveBeenCalledExactlyOnceWith(false);
	});

	it('uses labelled dialog metadata and closes only from the overlay surface', async () => {
		const setIsModalOpened = vi.fn();

		render(
			<Modal
				aria-labelledby='dialog-title'
				aria-describedby='dialog-description'
				setIsModalOpened={setIsModalOpened}
			>
				<h2 id='dialog-title'>Confirm action</h2>
				<p id='dialog-description'>This action cannot be undone.</p>
			</Modal>
		);
		const dialog = screen.getByRole('dialog', { name: 'Confirm action' });
		// The backdrop is intentionally non-interactive, so it has no role-based query.
		// eslint-disable-next-line testing-library/no-node-access
		const overlay = dialog.parentElement;

		if (!overlay) {
			throw new Error('Expected the dialog to have an overlay container.');
		}

		expect(dialog).toHaveAccessibleDescription('This action cannot be undone.');
		fireEvent.click(dialog);
		expect(setIsModalOpened).not.toHaveBeenCalled();

		fireEvent.click(overlay);
		fireEvent.click(overlay);

		await waitFor(() => {
			expect(setIsModalOpened).toHaveBeenCalledTimes(1);
		});
	});
});
