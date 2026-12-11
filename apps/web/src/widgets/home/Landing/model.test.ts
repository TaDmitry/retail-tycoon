import { describe, expect, it, vi } from 'vitest';

import { checkLanding, type LandingReader } from './model';

describe('checkLanding', () => {
	it('skips the save check for guests', async () => {
		const readSave = vi.fn<LandingReader['readSave']>();
		const report = vi.fn();

		await checkLanding({ readViewer: () => Promise.resolve('guest'), readSave }, report);

		expect(report.mock.calls).toEqual([[{ kind: 'checking-viewer' }], [{ kind: 'guest' }]]);
		expect(readSave).not.toHaveBeenCalled();
	});

	it('does not assume the viewer is a guest when the account check fails', async () => {
		const readSave = vi.fn<LandingReader['readSave']>();
		const report = vi.fn();

		await checkLanding(
			{
				readViewer: vi.fn<LandingReader['readViewer']>().mockRejectedValue(new Error()),
				readSave,
			},
			report
		);

		expect(report).toHaveBeenLastCalledWith({ kind: 'viewer-error' });
		expect(readSave).not.toHaveBeenCalled();
	});

	it('reports a save check in progress and preserves the saved version', async () => {
		const report = vi.fn();

		await checkLanding(
			{
				readViewer: () => Promise.resolve('account'),
				readSave: () => Promise.resolve({ version: 'server-version' }),
			},
			report
		);

		expect(report.mock.calls).toEqual([
			[{ kind: 'checking-viewer' }],
			[{ kind: 'checking-save' }],
			[{ kind: 'saved', saveVersion: 'server-version' }],
		]);
	});

	it('reports an empty slot only after a successful check', async () => {
		const report = vi.fn();

		await checkLanding(
			{ readViewer: () => Promise.resolve('account'), readSave: () => Promise.resolve(null) },
			report
		);

		expect(report).toHaveBeenLastCalledWith({ kind: 'empty' });
	});

	it('preserves a save error as an unknown save state', async () => {
		const report = vi.fn();

		await checkLanding(
			{
				readViewer: () => Promise.resolve('account'),
				readSave: vi.fn<LandingReader['readSave']>().mockRejectedValue(new Error()),
			},
			report
		);

		expect(report).toHaveBeenLastCalledWith({ kind: 'save-error' });
	});
});
