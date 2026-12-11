import { afterEach, describe, expect, it, vi } from 'vitest';

import { act, render, screen } from '@/shared/lib/tests/render';

import { Notification } from './Notification';

describe('Notification', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it('auto closes after the configured duration and calls the latest close handler', async () => {
		vi.useFakeTimers();
		const firstOnClose = vi.fn();
		const latestOnClose = vi.fn();

		const { rerender } = render(
			<Notification
				text='Saved'
				onClose={firstOnClose}
				duration={1000}
			/>
		);

		expect(screen.getByRole('status')).toHaveTextContent('Saved');

		await act(async () => {
			await vi.advanceTimersByTimeAsync(16);
		});

		rerender(
			<Notification
				text='Saved'
				onClose={latestOnClose}
				duration={1000}
			/>
		);

		await act(async () => {
			await vi.advanceTimersByTimeAsync(1000);
		});
		expect(latestOnClose).not.toHaveBeenCalled();
		await act(async () => {
			await vi.advanceTimersByTimeAsync(300);
		});

		expect(firstOnClose).not.toHaveBeenCalled();
		expect(latestOnClose).toHaveBeenCalledTimes(1);
		expect(screen.queryByRole('status')).not.toBeInTheDocument();
	});
});
