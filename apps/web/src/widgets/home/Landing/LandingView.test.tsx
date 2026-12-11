import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { render, screen, waitFor, within } from '@/shared/lib/tests/render';
import en from '@/shared/messages/en';

import { LandingView } from './LandingView';
import type { LandingReader } from './model';

vi.mock('@/shared/config/i18n/navigation', () => ({ Link: 'a' }));

const copy = en.home;
const slots = { languages: null, intro: null };

describe('LandingView', () => {
	it('carries the play intent from the guest dialog and the home intent from navigation', async () => {
		const user = userEvent.setup();
		const onAuthRequest = vi.fn();
		render(
			<LandingView
				{...slots}
				copy={copy}
				initialState={{ kind: 'guest' }}
				onAuthRequest={onAuthRequest}
			/>
		);

		await user.click(screen.getByRole('button', { name: 'Register' }));
		expect(onAuthRequest).toHaveBeenCalledWith({ mode: 'register', intent: 'home' });

		await user.click(screen.getByRole('button', { name: 'Play' }));
		const dialog = screen.getByRole('dialog', { name: 'How would you like to play?' });
		expect(dialog).toHaveAccessibleDescription(copy.playPrompt);
		await user.click(within(dialog).getByRole('button', { name: 'Sign in' }));
		expect(onAuthRequest).toHaveBeenLastCalledWith({ mode: 'signIn', intent: 'play' });
		await user.click(within(dialog).getByRole('button', { name: 'Register' }));
		expect(onAuthRequest).toHaveBeenLastCalledWith({ mode: 'register', intent: 'play' });
	});

	it('sends only the guest game intent after an explicit choice', async () => {
		const user = userEvent.setup();
		const onAuthRequest = vi.fn();
		const onGameRequest = vi.fn();
		render(
			<LandingView
				{...slots}
				copy={copy}
				initialState={{ kind: 'guest' }}
				onAuthRequest={onAuthRequest}
				onGameRequest={onGameRequest}
			/>
		);

		const trigger = screen.getByRole('button', { name: 'Play' });
		await user.click(trigger);
		const dialog = screen.getByRole('dialog', { name: 'How would you like to play?' });
		expect(dialog).toHaveAccessibleDescription(copy.playPrompt);
		expect(onGameRequest).not.toHaveBeenCalled();

		await user.click(within(dialog).getByRole('button', { name: 'Play without an account' }));
		expect(onGameRequest).toHaveBeenCalledExactlyOnceWith({ kind: 'start-guest' });
		expect(onAuthRequest).not.toHaveBeenCalled();
		expect(dialog).not.toBeInTheDocument();
		expect(trigger).toHaveFocus();
	});

	it('dismisses the guest choice without requesting a session or authentication', async () => {
		const user = userEvent.setup();
		const onAuthRequest = vi.fn();
		const onGameRequest = vi.fn();
		render(
			<LandingView
				{...slots}
				copy={copy}
				initialState={{ kind: 'guest' }}
				onAuthRequest={onAuthRequest}
				onGameRequest={onGameRequest}
			/>
		);

		const trigger = screen.getByRole('button', { name: 'Play' });
		await user.click(trigger);
		const dialog = screen.getByRole('dialog', { name: 'How would you like to play?' });
		await user.click(within(dialog).getByRole('button', { name: 'Close' }));
		expect(dialog).not.toBeInTheDocument();
		expect(trigger).toHaveFocus();
		expect(onGameRequest).not.toHaveBeenCalled();
		expect(onAuthRequest).not.toHaveBeenCalled();
	});

	it('emits the start intent for an account with an empty save slot', async () => {
		const user = userEvent.setup();
		const onGameRequest = vi.fn();
		render(
			<LandingView
				{...slots}
				copy={copy}
				initialState={{ kind: 'empty' }}
				onGameRequest={onGameRequest}
			/>
		);

		await user.click(screen.getByRole('button', { name: 'Play' }));
		expect(onGameRequest).toHaveBeenCalledWith({ kind: 'start' });
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
	});

	it('includes the observed save version when continuing', async () => {
		const user = userEvent.setup();
		const onGameRequest = vi.fn();
		render(
			<LandingView
				{...slots}
				copy={copy}
				initialState={{ kind: 'saved', saveVersion: 'shown-version' }}
				onGameRequest={onGameRequest}
			/>
		);

		await user.click(screen.getByRole('button', { name: 'Continue game' }));
		expect(onGameRequest).toHaveBeenCalledWith({ kind: 'continue', saveVersion: 'shown-version' });
	});

	it('only sends the replacement after explicit confirmation', async () => {
		const user = userEvent.setup();
		const onGameRequest = vi.fn();
		render(
			<LandingView
				{...slots}
				copy={copy}
				initialState={{ kind: 'saved', saveVersion: 'shown-version' }}
				onGameRequest={onGameRequest}
			/>
		);

		const trigger = screen.getByRole('button', { name: 'Start a new game' });
		await user.click(trigger);
		const dialog = screen.getByRole('dialog', { name: 'Start a new game?' });
		expect(dialog).toHaveAccessibleDescription(copy.resetPrompt);
		expect(onGameRequest).not.toHaveBeenCalled();

		await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
		expect(dialog).not.toBeInTheDocument();
		expect(trigger).toHaveFocus();
		expect(onGameRequest).not.toHaveBeenCalled();

		await user.click(trigger);
		await user.click(screen.getByRole('button', { name: 'Delete progress and start over' }));
		expect(onGameRequest).toHaveBeenCalledExactlyOnceWith({
			kind: 'replace',
			saveVersion: 'shown-version',
		});
	});

	it('keeps the save status when confirmation has no integration', async () => {
		const user = userEvent.setup();
		render(
			<LandingView
				{...slots}
				copy={copy}
				initialState={{ kind: 'saved', saveVersion: 'shown-version' }}
			/>
		);

		await user.click(screen.getByRole('button', { name: 'Start a new game' }));
		await user.click(screen.getByRole('button', { name: 'Delete progress and start over' }));
		expect(screen.getByRole('status')).toHaveTextContent(copy.gameUnavailable);
		expect(screen.getByRole('button', { name: 'Continue game' })).toBeEnabled();
		expect(screen.queryByRole('button', { name: 'Play' })).not.toBeInTheDocument();
	});

	it('rechecks account and save after an error and retains keyboard focus on the primary action', async () => {
		const user = userEvent.setup();
		const account = Promise.withResolvers<'account'>();
		const save = Promise.withResolvers<{ version: string }>();
		const readViewer = vi.fn<LandingReader['readViewer']>().mockReturnValue(account.promise);
		const readSave = vi.fn<LandingReader['readSave']>().mockReturnValue(save.promise);
		render(
			<LandingView
				{...slots}
				copy={copy}
				initialState={{ kind: 'save-error' }}
				reader={{ readViewer, readSave }}
			/>
		);

		expect(screen.getByRole('status')).toHaveTextContent(copy.saveError);
		expect(screen.queryByRole('button', { name: 'Play' })).not.toBeInTheDocument();
		await user.click(screen.getByRole('button', { name: 'Try again' }));
		const pending = screen.getByRole('button', { name: 'Please wait' });
		expect(pending).toHaveFocus();
		expect(pending).toHaveAttribute('aria-disabled', 'true');
		expect(screen.getByRole('status')).toHaveTextContent(copy.checkingViewer);
		expect(readSave).not.toHaveBeenCalled();
		await user.keyboard('{Enter}');
		expect(readViewer).toHaveBeenCalledTimes(1);

		account.resolve('account');
		await waitFor(() => {
			expect(screen.getByRole('status')).toHaveTextContent(copy.checkingSave);
		});

		save.resolve({ version: 'new-version' });
		expect(await screen.findByRole('button', { name: 'Continue game' })).toHaveFocus();
	});
});
