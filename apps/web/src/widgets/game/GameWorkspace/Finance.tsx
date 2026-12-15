import {
	campaignRentDay,
	catalog,
	currentFinances,
	defaultFilter,
	type FinanceFilter,
	type FinanceTotals,
	type FinanceView,
	type Game,
	operationNames,
	operationTypes,
	pageSize,
	version,
} from '@retail-tycoon/game-core';
import { useEffect, useState } from 'react';

import { readFinance } from '@/features/game/session';
import type en from '@/shared/messages/en';
import { Button, Input, Modal } from '@/shared/ui';

import { Figures, FinanceHistory } from './FinanceHistory';
import styles from './GameWorkspace.module.scss';
import { moneyFormatter } from './money';
import type { Controls } from './Trade';

type Labels = typeof en.home.game;
type Copy = Labels['finance'];
const totals = [
	'revenue',
	'costOfGoods',
	'gross',
	'operating',
	'expansion',
	'net',
	'inflow',
	'outflow',
	'purchased',
	'rent',
	'withdrawn',
	'purchases',
	'average',
] as const;

function Totals({
	title,
	total,
	copy,
	money,
	mixedRows = false,
}: {
	title: string;
	total: FinanceTotals;
	copy: Copy;
	money: ReturnType<typeof moneyFormatter>;
	mixedRows?: boolean;
}) {
	return (
		<details
			className={styles.financeDetails}
			open
		>
			<summary>{title}</summary>
			<Figures
				items={totals
					.filter((field) => field !== 'average' || !mixedRows)
					.map((field) => {
						const value = total[field];
						return [
							copy[field],
							value === null ? copy.noValue : field === 'purchases' ? value : money(value),
						];
					})}
			/>
		</details>
	);
}

function Withdrawal({
	game,
	copy,
	locale,
	controls,
}: {
	game: Game;
	copy: Labels;
	locale: string;
	controls: Controls;
}) {
	const [open, setOpen] = useState(false);
	const [amount, setAmount] = useState('');
	const [confirmed, setConfirmed] = useState<number>();
	const money = moneyFormatter(locale);
	const text = copy.finance;
	const current = currentFinances(game);
	const limit = BigInt(current.limit);
	const pieces = /^(\d{1,14})(?:[.,](\d{1,2}))?$/u.exec(amount.trim());
	const cents = pieces?.[1]
		? BigInt(pieces[1]) * 100n + BigInt((pieces[2] ?? '').padEnd(2, '0'))
		: 0n;
	const hint =
		cents <= 0n
			? text.enterAmount
			: cents > BigInt(current.business)
				? copy.funds
				: cents > BigInt(current.available)
					? copy.reserve
					: cents > limit
						? copy.withdrawLimit
						: undefined;
	const close = () => {
		setOpen(false);
		setConfirmed(undefined);
		setAmount('');
		controls.clear();
	};
	return (
		<>
			<p>
				{text.limit} <strong>{money(limit)}</strong> · {text.profitLimit}
			</p>
			<Button
				text={text.withdraw}
				disabled={controls.busy || !limit}
				onClick={() => {
					controls.clear();
					setOpen(true);
				}}
			/>
			{open && (
				<Modal
					aria-labelledby='withdraw-heading'
					withBackground
					closeOnBackdropClick={false}
					preventClose={controls.pending}
					setIsModalOpened={close}
					classNameContent={styles.modal}
				>
					<form
						className={styles.form}
						onSubmit={(event) => {
							event.preventDefault();
							if (hint || controls.busy) return;
							if (confirmed === undefined) setConfirmed(Number(cents));
							else
								controls.submit({ kind: 'withdraw', amountCents: confirmed }, () => {
									setOpen(false);
									setConfirmed(undefined);
									setAmount('');
								});
						}}
					>
						<h2 id='withdraw-heading'>{text.withdraw}</h2>
						{confirmed === undefined ? (
							<label>
								{text.amount}
								<Input
									value={amount}
									inputMode='decimal'
									maxLength={18}
									aria-describedby='withdraw-hint'
									onChange={(event) => {
										setAmount(event.target.value);
									}}
								/>
							</label>
						) : (
							<p>
								{text.confirmText} <strong>{money(confirmed)}</strong>
							</p>
						)}
						<p id='withdraw-hint'>{hint ?? text.limit + ' ' + money(limit)}</p>
						{controls.feedback}
						<Button
							type='submit'
							disabled={controls.busy || Boolean(hint)}
							text={
								controls.pending
									? text.sending
									: confirmed === undefined
										? text.review
										: text.confirm
							}
						/>
						<Button
							text={text.cancel}
							disabled={controls.pending}
							onClick={close}
						/>
					</form>
				</Modal>
			)}
		</>
	);
}

export function Finance({
	game,
	mode,
	locale,
	copy,
	controls,
}: {
	game: Game;
	mode: 'guest' | 'account';
	locale: string;
	copy: Labels;
	controls: Controls;
}) {
	const [draft, setDraft] = useState(defaultFilter);
	const [filter, setFilter] = useState(defaultFilter);
	const [result, setResult] = useState<{
		filter: FinanceFilter;
		version: string;
		view?: FinanceView;
		changed?: boolean;
	}>();
	const [request, retry] = useState(0);
	const [rangeError, setRangeError] = useState(false);
	const gameVersion = version(game);
	useEffect(() => {
		const abort = new AbortController();
		readFinance(mode, game, filter, abort.signal).then(
			(view) => {
				if (!abort.signal.aborted) setResult({ version: gameVersion, filter, view });
			},
			(error: unknown) => {
				if (!abort.signal.aborted)
					setResult({
						version: gameVersion,
						filter,
						changed: error instanceof Error && error.message === 'changed',
					});
			}
		);
		return () => {
			abort.abort();
		};
	}, [filter, game, gameVersion, mode, request]);
	const status = result?.version === gameVersion && result.filter === filter ? result : undefined;
	const view = status?.view;
	const current = view?.current;
	const text = copy.finance;
	const money = moneyFormatter(locale);
	const language = locale === 'ru' ? 'ru' : 'en';
	const pages = view ? Math.max(1, Math.ceil(view.count / pageSize)) : 1;
	return (
		<section
			aria-labelledby='finance-title'
			className={styles.inventory}
		>
			<h2 id='finance-title'>{text.summary}</h2>
			{current && (
				<>
					<h3>{text.current}</h3>
					<Figures
						items={[
							...(
								['business', 'reserved', 'available', 'personal', 'inventory', 'capital'] as const
							).map((field): [string, string] => [text[field], money(current[field])]),
							...(current.nextRent === null
								? [[text.nextRent, text.noPayment] as [string, string]]
								: game.outlets
										.filter(({ rent }) => campaignRentDay(game, rent) !== null)
										.map(({ id, type, rent }): [string, string] => [
											game.outlets.length === 1
												? text.nextRent
												: text.nextRent + ' · ' + copy[type] + ' ' + String(id),
											text.day + ' ' + String(rent.nextDay) + ' · ' + money(rent.amountCents),
										])),
						]}
					/>
				</>
			)}
			{view?.audit.status === 'mismatch' && <p role='alert'>{text.unconfirmedResults}</p>}
			{view?.total && (
				<Totals
					title={text.allTime}
					total={view.total}
					copy={text}
					money={money}
				/>
			)}
			<h3>{text.journal}</h3>
			<form
				className={styles.filters}
				onSubmit={(event) => {
					event.preventDefault();
					setRangeError(draft.from > draft.to);
					if (draft.from <= draft.to) setFilter({ ...draft, page: 1 });
				}}
			>
				<label>
					{text.search}
					<Input
						type='search'
						value={draft.query}
						maxLength={100}
						onChange={(event) => {
							setDraft({ ...draft, query: event.target.value });
						}}
					/>
				</label>
				<label>
					{text.from}
					<Input
						type='number'
						min={1}
						max={365}
						required
						value={draft.from || ''}
						onChange={(event) => {
							setDraft({ ...draft, from: Number(event.target.value) });
						}}
					/>
				</label>
				<label>
					{text.to}
					<Input
						type='number'
						min={1}
						max={365}
						required
						value={draft.to || ''}
						onChange={(event) => {
							setDraft({ ...draft, to: Number(event.target.value) });
						}}
					/>
				</label>
				<label>
					{text.scope}
					<select
						value={draft.scope}
						onChange={(event) => {
							const value = event.target.value;
							setDraft({
								...draft,
								scope: value === 'all' || value === 'business' ? value : Number(value),
							});
						}}
					>
						<option value='all'>{text.all}</option>
						{game.outlets.map((outlet) => (
							<option
								key={outlet.id}
								value={outlet.id}
							>
								{copy[outlet.type]} {outlet.id}
							</option>
						))}
						<option value='business'>{text.businessOnly}</option>
					</select>
				</label>
				<label>
					{text.type}
					<select
						value={draft.type}
						onChange={(event) => {
							setDraft({ ...draft, type: event.target.value as FinanceFilter['type'] });
						}}
					>
						<option value='all'>{text.all}</option>
						{operationTypes.map((type) => (
							<option
								key={type}
								value={type}
							>
								{operationNames[type][language]}
							</option>
						))}
					</select>
				</label>
				<label>
					{text.order}
					<select
						value={draft.order}
						onChange={(event) => {
							setDraft({ ...draft, order: event.target.value as FinanceFilter['order'] });
						}}
					>
						<option value='newest'>{text.newest}</option>
						<option value='oldest'>{text.oldest}</option>
					</select>
				</label>
				<Button
					text={text.apply}
					type='submit'
				/>
				{rangeError && <p role='alert'>{text.rangeError}</p>}
			</form>
			{!status && <p role='status'>{text.loading}</p>}
			{status && !view && (
				<div role='alert'>
					<p>{status.changed ? copy.changed : text.unavailable}</p>
					<Button
						text={status.changed ? copy.reload : text.retry}
						onClick={() => {
							if (status.changed) window.location.reload();
							else {
								setResult(undefined);
								retry(request + 1);
							}
						}}
					/>
				</div>
			)}
			{view && (
				<>
					{view.period && (
						<Totals
							title={text.period}
							total={view.period}
							copy={text}
							money={money}
						/>
					)}
					{view.filtered && (
						<Totals
							title={text.filtered}
							total={view.filtered}
							copy={text}
							money={money}
							mixedRows={filter.type !== 'all' || Boolean(filter.query.trim())}
						/>
					)}
					{view.operations.length ? (
						<FinanceHistory
							rows={view.operations}
							copy={text}
							language={language}
							money={money}
							related={(id) => {
								const query = { ...defaultFilter, query: id, order: filter.order };
								setDraft(query);
								setFilter(query);
							}}
						/>
					) : (
						<p>{text.noRows}</p>
					)}
				</>
			)}
			<div className={styles.filters}>
				<Button
					text={text.previous}
					disabled={!view || filter.page <= 1}
					onClick={() => {
						setFilter({ ...filter, page: filter.page - 1 });
					}}
				/>
				<span role='status'>
					{text.page} {filter.page} {text.of} {view ? pages : '…'}
				</span>
				<Button
					text={text.next}
					disabled={!view || filter.page >= pages}
					onClick={() => {
						setFilter({ ...filter, page: filter.page + 1 });
					}}
				/>
			</div>
			<h3>{text.audit}</h3>
			<p>{text.auditScope}</p>
			{view && (
				<>
					<p role='status'>
						{text[view.audit.status]} {text.opening} {view.audit.fromRevision}.
					</p>
					{view.audit.differences.length > 0 && (
						<ul>
							{view.audit.differences.map(
								({ field, productId, expected, actual, delta }, index) => {
									const name = catalog.find((item) => item.id === productId)?.name[language];
									const outlet = /^outlet\.(\d+)\.(.+)$/u.exec(field);
									const key = outlet?.[2] ?? field;
									const label = Object.hasOwn(text, key)
										? text[key as keyof Copy]
										: text.recordedOperation + ' ' + key;
									return (
										<li key={index}>
											<strong>
												{outlet ? text.outlet + ' ' + String(outlet[1]) + ' · ' : ''}
												{name ? name + ' · ' : ''}
												{label}
											</strong>
											<Figures
												items={[
													[text.expected, expected],
													[text.actual, actual],
													[text.difference, delta ?? text.noValue],
												]}
											/>
										</li>
									);
								}
							)}
						</ul>
					)}
				</>
			)}
			{current && (
				<Withdrawal
					game={game}
					copy={copy}
					locale={locale}
					controls={controls}
				/>
			)}
		</section>
	);
}
