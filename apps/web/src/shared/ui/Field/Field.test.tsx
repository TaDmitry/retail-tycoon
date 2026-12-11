import { describe, expect, it } from 'vitest';

import { render, screen } from '@/shared/lib/tests/render';

import { Field } from './Field';

describe('Field', () => {
	it('exposes stable ids for control descriptions and announces errors', () => {
		render(
			<Field
				label='Project name'
				htmlFor='project-name'
				error='Enter a project name'
				errorId='project-name-error'
			>
				<input
					id='project-name'
					aria-describedby='project-name-error'
				/>
			</Field>
		);

		expect(screen.getByLabelText('Project name')).toHaveAttribute(
			'aria-describedby',
			'project-name-error'
		);
		expect(screen.getByRole('alert')).toHaveAttribute('id', 'project-name-error');
	});

	it('marks required labels visually without adding the symbol to the accessible name', () => {
		render(
			<Field
				label='Project name'
				htmlFor='required-project-name'
				required
			>
				<input
					id='required-project-name'
					required
				/>
			</Field>
		);

		const input = screen.getByRole('textbox', { name: 'Project name' });
		const marker = screen.getByText('*');

		expect(input).toBeRequired();
		expect(marker).toHaveTextContent('*');
	});
});
