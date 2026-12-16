import {
	activeAd,
	availableBusiness,
	defaultFilter,
	type FinanceFilter,
	type Game,
	hasEnvironmentEconomy,
	type MarketingOfferId,
	marketingOffers,
	type TradingOutlet,
} from '@retail-tycoon/game-core';
import clsx from 'clsx';
import { useRef, useState } from 'react';

import type en from '@/shared/messages/en';
import { Button, InfoTooltip, Modal, Progress } from '@/shared/ui';

import { Figures } from './FinanceHistory';
import styles from './GameWorkspace.module.scss';
import { moneyFormatter } from './money';
import type { Controls } from './Trade';

type Copy = typeof en.home.game;
const offers = Object.keys(marketingOffers) as MarketingOfferId[];

export function Marketing({
	game,
	outlet,
	copy,
	locale,
	controls,
	viewPurchase,
}: {
	game: Game;
	outlet: TradingOutlet;
	copy: Copy;
	locale: string;
	controls: Controls;
	viewPurchase: (filter: FinanceFilter) => void;
}) {
	const [review, setReview] = useState<{ offerId: MarketingOfferId; replace: string | null }>();
	const heading = useRef<HTMLHeadingElement>(null);
	const text = copy.ads;
	const money = moneyFormatter(locale);
	const lang = locale === 'ru' ? 'ru' : 'en';
	const percent = new Intl.NumberFormat(locale, {
		style: 'percent',
		signDisplay: 'always',
		maximumFractionDigits: 1,
	});
	const boost = (bps: number) => percent.format(bps / 10_000);
	const active = activeAd(game, outlet.id);
	const remaining = active ? Math.max(0, active.endDay - (game.reports.at(-1)?.day ?? 0)) : 0;
	const terms = review ? marketingOffers[review.offerId] : undefined;
	const unavailable = !hasEnvironmentEconomy(game.economyVersion);
	const startDay = game.day;
	const close = () => {
		setReview(undefined);
		controls.clear();
	};
	const date = (first: number, last: number) => [first, last].join('–');
	return (
		<section
			className={styles.inventory}
			aria-labelledby='marketing-title'
		>
			<div className={styles.sectionHeader}>
				<p className={styles.eyebrow}>
					{copy[outlet.type]} {outlet.id}
				</p>
				<div className={styles.headline}>
					<h2
						id='marketing-title'
						tabIndex={-1}
						ref={heading}
					>
						{copy.marketing}
					</h2>
					<InfoTooltip
						ariaLabel={text.traffic}
						content={text.trafficNote}
					/>
				</div>
				<p>{text.intro}</p>
			</div>
			{unavailable ? (
				<p>{copy.marketingUnavailable}</p>
			) : (
				<>
					<section
						className={styles.featurePaper}
						aria-labelledby='active-campaign-title'
					>
						<h3 id='active-campaign-title'>{text.active}</h3>
						{active ? (
							<>
								<strong>{marketingOffers[active.offerId].name[lang]}</strong>
								<Figures
									items={[
										[text.traffic, boost(active.boostBps)],
										[text.date, date(active.startDay, active.endDay)],
										[text.remaining, remaining],
										[text.price, money(active.costCents)],
									]}
								/>
								<Progress
									value={remaining}
									max={marketingOffers[active.offerId].durationDays}
									aria-label={text.remaining}
								/>
								<Button
									text={text.operation}
									onClick={() => {
										viewPurchase({
											...defaultFilter,
											query: active.campaignId + ':1',
											scope: outlet.id,
											type: 'marketing',
											from: active.startDay,
											to: active.startDay,
										});
									}}
								/>
							</>
						) : (
							<p>{text.none}</p>
						)}
					</section>
					{game.status === 'active' && (
						<section
							className={styles.inventory}
							aria-labelledby='campaign-offers-title'
						>
							<h3 id='campaign-offers-title'>{text.offers}</h3>
							<p>{text.trafficNote}</p>
							<ul className={styles.offerGrid}>
								{offers.map((offerId, index) => {
									const offer = marketingOffers[offerId];
									const offerTitleId = 'campaign-offer-' + offerId;
									const block =
										offer.costCents > game.businessCents
											? copy.funds
											: offer.costCents > availableBusiness(game)
												? copy.reserve
												: null;
									return (
										<li
											key={offerId}
											className={clsx(styles.item, styles.offer)}
										>
											<p className={styles.eyebrow}>{String(index + 1).padStart(2, '0')}</p>
											<h4 id={offerTitleId}>{offer.name[lang]}</h4>
											<Figures
												rows
												items={[
													[text.price, money(offer.costCents)],
													[text.traffic, boost(offer.boostBps)],
													[text.duration, offer.durationDays],
												]}
											/>
											{block && <p id={'campaign-block-' + offerId}>{block}</p>}
											<Button
												text={text.review}
												disabled={controls.busy || !!block}
												aria-haspopup='dialog'
												aria-describedby={
													block ? offerTitleId + ' campaign-block-' + offerId : offerTitleId
												}
												onClick={() => {
													controls.clear();
													setReview({ offerId, replace: active?.campaignId ?? null });
												}}
											/>
										</li>
									);
								})}
							</ul>
						</section>
					)}
				</>
			)}
			{review && terms && (
				<Modal
					aria-label={review.replace ? text.replace : text.review}
					withBackground
					closeOnBackdropClick={false}
					preventClose={controls.pending}
					setIsModalOpened={close}
					classNameContent={styles.modal}
				>
					<div className={styles.form}>
						<h2>{review.replace ? text.replace : text.review}</h2>
						<p>
							{terms.name[lang]} · {copy[outlet.type]} {outlet.id}
						</p>
						<Figures
							items={[
								[text.price, money(terms.costCents)],
								[text.traffic, boost(terms.boostBps)],
								[text.date, date(startDay, startDay + terms.durationDays - 1)],
							]}
						/>
						{review.replace && (
							<p>
								{text.replacement} {text.remaining}: {remaining}.
							</p>
						)}
						{controls.feedback}
						<Button
							className={styles.primary}
							text={review.replace ? text.confirmReplace : text.start}
							disabled={controls.busy}
							onClick={() => {
								controls.submit(
									{ kind: 'advertise', offerId: review.offerId, replaceCampaignId: review.replace },
									() => {
										setReview(undefined);
										requestAnimationFrame(() => {
											heading.current?.focus();
										});
									}
								);
							}}
						/>
						<Button
							text={copy.cancel}
							disabled={controls.pending}
							onClick={close}
						/>
					</div>
				</Modal>
			)}
		</section>
	);
}
