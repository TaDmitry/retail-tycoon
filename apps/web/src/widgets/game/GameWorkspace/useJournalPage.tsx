import { type Game, pageSize, version } from '@retail-tycoon/game-core';
import { useEffect, useState } from 'react';

import type en from '@/shared/messages/en';
import { Button } from '@/shared/ui';

import styles from './GameWorkspace.module.scss';

type Mode = 'guest' | 'account';

// Both journals must discard stale responses when a command or a filter changes.
export function useJournalPage<Filter extends { page: number }, View extends { count: number }>(
	read: (mode: Mode, game: Game, filter: Filter, signal: AbortSignal) => Promise<View>,
	mode: Mode,
	game: Game,
	filter: Filter,
	setFilter: (filter: Filter) => void,
	copy: typeof en.home.game,
	labels: { loading: string; unavailable: string }
) {
	const [result, setResult] = useState<{
		filter: Filter;
		version: string;
		view?: View;
		changed?: boolean;
	}>();
	const [request, retry] = useState(0);
	const gameVersion = version(game);
	useEffect(() => {
		const abort = new AbortController();
		read(mode, game, filter, abort.signal).then(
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
	}, [filter, game, gameVersion, mode, request, read]);
	const status = result?.version === gameVersion && result.filter === filter ? result : undefined;
	const view = status?.view;
	const text = copy.finance;
	const pages = view ? Math.max(1, Math.ceil(view.count / pageSize)) : 1;
	const feedback = !status ? (
		<p role='status'>{labels.loading}</p>
	) : !view ? (
		<div role='alert'>
			<p>{status.changed ? copy.changed : labels.unavailable}</p>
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
	) : null;
	const pagination = (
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
	);
	return { view, feedback, pagination };
}
