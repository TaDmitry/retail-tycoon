import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { act, fireEvent, render, screen, waitFor } from '@/shared/lib/tests/render';

import { InfoTooltip } from './InfoTooltip';

const TOOLTIP_LABEL = 'More information';
const TOOLTIP_CONTENT = 'A concise explanation of this option.';

function renderTooltip() {
	return render(
		<InfoTooltip
			ariaLabel={TOOLTIP_LABEL}
			content={TOOLTIP_CONTENT}
		/>
	);
}

afterEach(() => {
	vi.useRealTimers();
});

describe('InfoTooltip', () => {
	it('opens on hover and closes after pointer leaves', async () => {
		const user = userEvent.setup();

		renderTooltip();

		const trigger = screen.getByRole('button', { name: TOOLTIP_LABEL });

		await user.hover(trigger);

		expect(screen.getByRole('tooltip')).toHaveTextContent(TOOLTIP_CONTENT);
		expect(trigger).toHaveAttribute('aria-describedby', screen.getByRole('tooltip').id);

		await user.unhover(trigger);

		await waitFor(() => {
			expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
		});
	});

	it('opens on keyboard focus and closes after focus leaves', async () => {
		const user = userEvent.setup();

		render(
			<>
				<InfoTooltip
					ariaLabel={TOOLTIP_LABEL}
					content={TOOLTIP_CONTENT}
				/>
				<button type='button'>Next control</button>
			</>
		);

		await user.tab();

		expect(screen.getByRole('button', { name: TOOLTIP_LABEL })).toHaveFocus();
		expect(screen.getByRole('tooltip')).toBeInTheDocument();

		await user.tab();

		expect(screen.getByRole('button', { name: 'Next control' })).toHaveFocus();
		expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
	});

	it('toggles on click and closes on outside pointer interaction', async () => {
		const user = userEvent.setup();

		render(
			<>
				<InfoTooltip
					ariaLabel={TOOLTIP_LABEL}
					content={TOOLTIP_CONTENT}
				/>
				<button type='button'>Outside</button>
			</>
		);

		const trigger = screen.getByRole('button', { name: TOOLTIP_LABEL });

		await user.click(trigger);
		expect(screen.getByRole('tooltip')).toBeInTheDocument();

		await user.click(trigger);
		expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

		await user.click(trigger);
		await user.click(screen.getByRole('button', { name: 'Outside' }));

		expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
	});

	it('keeps a click-pinned tooltip open when the pointer leaves', () => {
		vi.useFakeTimers();
		renderTooltip();

		const trigger = screen.getByRole('button', { name: TOOLTIP_LABEL });

		fireEvent.click(trigger);
		fireEvent.mouseLeave(trigger);
		act(() => {
			vi.advanceTimersByTime(200);
		});

		expect(screen.getByRole('tooltip')).toBeInTheDocument();
	});

	it('closes on Escape and keeps focus on the trigger', async () => {
		const user = userEvent.setup();

		renderTooltip();

		const trigger = screen.getByRole('button', { name: TOOLTIP_LABEL });

		await user.click(trigger);
		await user.keyboard('{Escape}');

		expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
		expect(trigger).toHaveFocus();
	});

	it('renders the bounded tooltip in a body portal without inline positioning', async () => {
		const user = userEvent.setup();
		const { container } = renderTooltip();

		await user.hover(screen.getByRole('button', { name: TOOLTIP_LABEL }));

		const tooltip = screen.getByRole('tooltip');

		expect(document.body).toContainElement(tooltip);
		expect(container).not.toContainElement(tooltip);
		expect(tooltip.className).toMatch(/tooltip/u);
		expect(tooltip).not.toHaveAttribute('style');
	});

	it('does not invoke a parent selection handler from the separate trigger', async () => {
		const user = userEvent.setup();
		const handleSelection = vi.fn();

		render(
			<div onClick={handleSelection}>
				<InfoTooltip
					ariaLabel={TOOLTIP_LABEL}
					content={TOOLTIP_CONTENT}
				/>
			</div>
		);

		const trigger = screen.getByRole('button', { name: TOOLTIP_LABEL });

		await user.click(trigger);

		expect(handleSelection).not.toHaveBeenCalled();
		expect(trigger).not.toContainElement(screen.getByRole('tooltip'));
	});
});
