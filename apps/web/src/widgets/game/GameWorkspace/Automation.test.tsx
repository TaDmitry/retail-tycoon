import {
	createGame,
	encodeGuest,
	type Entry,
	execute,
	type Intent,
	pack,
	pageSize,
} from '@retail-tycoon/game-core';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { readGuest } from '@/features/game/session';
import { render, screen, within } from '@/shared/lib/tests/render';
import en from '@/shared/messages/en';

import { GameWorkspace } from './index';

vi.mock('@/shared/config/i18n/navigation', () => ({ Link: 'a' }));

const seed = '00000000-0000-4000-8000-000000000001';
const copy = en.home;
const text = copy.game.restock;

afterEach(() => {
	sessionStorage.removeItem('retail.guest');
	vi.unstubAllGlobals();
});

async function editor(mode: 'guest' | 'account') {
	const user = userEvent.setup();
	render(
		<GameWorkspace
			copy={copy}
			locale='en'
			languages={null}
			intro={null}
			mode={mode}
		/>
	);
	await user.click(await screen.findByRole('button', { name: copy.game.automation }));
	const opener = screen.getByRole('button', { name: text.create });
	await user.click(opener);
	const dialog = screen.getByRole('dialog', { name: text.create });
	const field = (name: string) => within(dialog).getByRole('textbox', { name });
	const submit = within(dialog).getByRole('button', { name: text.save });
	return { user, opener, dialog, field, submit };
}

it('validates whole units, preserves the last safe cent and excludes disabled pairs from creation', async () => {
	const game = createGame(crypto.randomUUID(), seed);
	sessionStorage.setItem('retail.guest', encodeGuest(game, []));
	const { user, opener, dialog, field, submit } = await editor('guest');
	expect(dialog).toHaveFocus();
	await user.tab();
	expect(within(dialog).getByRole('combobox', { name: text.product })).toHaveFocus();
	const threshold = field(text.threshold);
	await user.type(threshold, '501');
	expect(threshold).toHaveAccessibleDescription(text.whole + ' 1–500');
	await user.clear(threshold);
	await user.type(threshold, '30');
	await user.type(field(text.quantity), '100');
	const budget = field(text.maxBudget);
	await user.type(budget, '90071992547409,92');
	expect(budget).toHaveAccessibleDescription(text.positive);
	expect(submit).toBeDisabled();
	await user.keyboard('{Backspace}1');
	await user.click(submit);
	expect(await screen.findByText(copy.game.rule)).toBeVisible();
	expect(opener).toHaveFocus();
	expect(await readGuest()).toMatchObject({
		game: {
			day: 1,
			revision: 2,
			businessCents: game.businessCents,
			rules: [
				{
					ruleId: '1:bread',
					threshold: 30,
					quantity: 100,
					maxUnitCents: null,
					maxBudgetCents: Number.MAX_SAFE_INTEGER,
					enabled: true,
				},
			],
		},
	});
	await user.click(screen.getByRole('button', { name: 'Disable · Bread' }));
	await user.click(await screen.findByRole('button', { name: 'Edit rule · Bread' }));
	expect(screen.getByRole('textbox', { name: text.maxBudget })).toHaveValue('90071992547409.91');
	await user.keyboard('{Escape}');
	await user.click(opener);
	expect(screen.queryByRole('option', { name: 'Bread' })).not.toBeInTheDocument();
});

it('keeps the pending account dialog open and retries the same command after a lost response', async () => {
	const game = createGame(crypto.randomUUID(), seed);
	const reply = Promise.withResolvers<Response>();
	const request = vi
		.fn<typeof fetch>()
		.mockResolvedValueOnce(Response.json({ game }))
		.mockReturnValueOnce(reply.promise)
		.mockResolvedValueOnce(new Response(null, { status: 412 }));
	vi.stubGlobal('fetch', request);
	const { user, dialog, field, submit } = await editor('account');
	await user.type(field(text.threshold), '1');
	await user.type(field(text.quantity), '10');
	await user.click(submit);
	await user.keyboard('{Escape}{Enter}');
	expect(dialog).toBeInTheDocument();
	expect(submit).toBeDisabled();
	expect(request).toHaveBeenCalledTimes(2);
	reply.reject(new Error('Disconnected'));
	expect(await within(dialog).findByRole('alert')).toHaveTextContent(copy.game.network);
	await user.click(submit);
	expect(await within(dialog).findByRole('alert')).toHaveTextContent(copy.game.changed);
	expect(request).toHaveBeenCalledTimes(3);
	expect(request.mock.calls[2]?.[1]?.body).toBe(request.mock.calls[1]?.[1]?.body);
});

it('allows an adaptive rule with no fixed draft and keeps a fixed quantity for switching back', async () => {
	const game = createGame(crypto.randomUUID(), seed);
	const cmd = {
		kind: 'buy' as const,
		gameId: game.id,
		revision: game.revision,
		outletId: 1,
		commandId: crypto.randomUUID(),
		lines: [{ productId: 'bread', quantity: 100, unitCents: 100 }],
	};
	const outcome = execute(game, cmd);
	if ('error' in outcome) throw new Error(outcome.error);
	sessionStorage.setItem('retail.guest', encodeGuest(outcome.game, [pack(cmd, outcome.effect)]));
	const { user, dialog, field, submit } = await editor('guest');
	const adapt = copy.game.adapt;
	await user.type(field(text.threshold), '101');
	await user.selectOptions(within(dialog).getByRole('combobox', { name: adapt.mode }), 'adaptive');
	expect(field(adapt.coverage)).toHaveValue('3');
	expect(within(dialog).getByText(/0 × \$1\.00 = \$0\.00/u)).toBeVisible();
	await user.click(submit);
	expect(await screen.findByText(copy.game.rule)).toBeVisible();
	expect(await readGuest()).toMatchObject({
		game: { rules: [{ mode: 'adaptive', quantity: 1, coverageDays: 3 }] },
	});
	await user.click(screen.getByRole('button', { name: 'Edit rule · Bread' }));
	const edit = screen.getByRole('dialog', { name: text.edit });
	await user.selectOptions(within(edit).getByRole('combobox', { name: adapt.mode }), 'fixed');
	expect(within(edit).getByRole('textbox', { name: text.quantity })).toHaveValue('1');
});

it('pages guest checks without rendering the full history and resets the page on filtering', async () => {
	let game = createGame(crypto.randomUUID(), seed);
	const entries: Entry[] = [];
	const run = (intent: Intent) => {
		const cmd = {
			...intent,
			gameId: game.id,
			commandId: crypto.randomUUID(),
			outletId: intent.kind === 'rule' ? 1 : null,
			revision: game.revision,
		};
		const result = execute(game, cmd);
		if ('error' in result) throw new Error(result.error);
		entries.push(pack(cmd, result.effect));
		game = result.game;
	};
	run({
		kind: 'rule',
		productId: 'bread',
		quantity: 100,
		threshold: 30,
		maxBudgetCents: 1,
		maxUnitCents: null,
		enabled: true,
	});
	for (let day = 1; day <= pageSize + 1; day++) run({ kind: 'advance', day });
	sessionStorage.setItem('retail.guest', encodeGuest(game, entries));
	const user = userEvent.setup();
	render(
		<GameWorkspace
			copy={copy}
			locale='en'
			languages={null}
			intro={null}
			mode='guest'
		/>
	);
	await user.click(await screen.findByRole('button', { name: copy.game.automation }));
	await user.click(screen.getByRole('button', { name: text.history }));
	expect(await screen.findByText('Page 1 of 2')).toBeVisible();
	expect(screen.getAllByRole('listitem')).toHaveLength(pageSize);
	await user.click(screen.getByRole('button', { name: copy.game.finance.next }));
	expect(await screen.findByText('Page 2 of 2')).toBeVisible();
	expect(screen.getByRole('listitem')).toHaveTextContent(
		'Day 1 · Outlet 1 · Bread · ' + text.reasons.budget
	);
	await user.selectOptions(screen.getByRole('combobox', { name: text.result }), 'purchased');
	expect(await screen.findByText(text.noChecks)).toBeVisible();
	expect(screen.getByText('Page 1 of 1')).toBeVisible();
});
