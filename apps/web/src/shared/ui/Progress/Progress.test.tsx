import { describe, expect, it } from 'vitest';

import { render, screen } from '@/shared/lib/tests/render';

import { Progress } from './Progress';

describe('Progress', () => {
	it('forwards native accessibility attributes and clamps its value', () => {
		render(
			<Progress
				value={120}
				aria-label='Project request progress'
			/>
		);

		const progress = screen.getByRole('progressbar', { name: 'Project request progress' });

		expect(progress).toHaveAttribute('value', '100');
	});
});
