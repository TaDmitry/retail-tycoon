import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { render, screen, waitFor } from '@/shared/lib/tests/render';

import { DatePicker } from './DatePicker';

describe('DatePicker', () => {
	it('localizes the calendar, disables dates before the minimum, and emits a calendar value', async () => {
		const user = userEvent.setup();
		const handleValueChange = vi.fn();

		render(
			<DatePicker
				value=''
				placeholder='Select a date'
				calendarLabel='Preferred launch date'
				minDate={new Date(2026, 7, 15)}
				onValueChange={handleValueChange}
			/>
		);

		const trigger = screen.getByRole('button', { name: 'Select a date' });
		await user.click(trigger);

		expect(screen.getByRole('dialog', { name: 'Preferred launch date' })).toBeVisible();
		expect(screen.getByRole('button', { name: /August 14/ })).toBeDisabled();

		await user.click(screen.getByRole('button', { name: /August 20/ }));

		expect(handleValueChange).toHaveBeenCalledWith('2026-08-20');
		expect(trigger).toHaveAttribute('aria-expanded', 'false');
		await waitFor(() => {
			expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		});
		expect(trigger).toHaveFocus();
	});

	it('closes on Escape and restores focus to the trigger', async () => {
		const user = userEvent.setup();

		render(
			<DatePicker
				value='2026-08-20'
				placeholder='Select a date'
				calendarLabel='Preferred launch date'
				minDate={new Date(2026, 7, 15)}
				onValueChange={vi.fn()}
			/>
		);

		const trigger = screen.getByRole('button', { name: '20 August 2026' });
		await user.click(trigger);
		await user.keyboard('{Escape}');

		expect(trigger).toHaveAttribute('aria-expanded', 'false');
		await waitFor(() => {
			expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		});
		expect(trigger).toHaveFocus();
	});

	it('uses the current application locale', async () => {
		const user = userEvent.setup();

		render(
			<DatePicker
				value='2026-08-20'
				placeholder='Выберите дату'
				calendarLabel='Желаемая дата запуска'
				minDate={new Date(2026, 7, 15)}
				onValueChange={vi.fn()}
			/>,
			{ locale: 'ru' }
		);

		await user.click(screen.getByRole('button', { name: '20 августа 2026' }));

		expect(screen.getByText('август 2026')).toBeVisible();
		expect(screen.getAllByRole('columnheader', { hidden: true })[0]).toHaveAttribute(
			'aria-label',
			'понедельник'
		);
	});
});
