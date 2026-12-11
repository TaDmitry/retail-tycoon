'use client';

import clsx from 'clsx';
import { format, isValid, parseISO, startOfDay, startOfMonth } from 'date-fns';
import { useLocale } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { type ChevronProps, DayPicker } from 'react-day-picker';
import { enUS, ru } from 'react-day-picker/locale';

import { formatDate } from '@/shared/lib/date';

import { Icon } from '../Icon/Icon';
import styles from './DatePicker.module.scss';

const CALENDAR_VALUE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const POPOVER_ANIMATION_DURATION_MS = 240;

const calendarLocales = { en: enUS, ru } as const;

export interface DatePickerProps {
	'id'?: string;
	'value'?: string;
	'onValueChange': (value: string) => void;
	'placeholder': string;
	'calendarLabel': string;
	'minDate'?: Date;
	'disabled'?: boolean;
	'hasError'?: boolean;
	'className'?: string;
	'aria-describedby'?: string;
	'aria-invalid'?: boolean | 'true' | 'false';
}

function parseCalendarValue(value?: string) {
	if (!value || !CALENDAR_VALUE_PATTERN.test(value)) return null;

	const date = parseISO(value);

	return isValid(date) ? date : null;
}

function CalendarChevron({ orientation, className }: ChevronProps) {
	return (
		<span
			className={clsx(styles.chevron, className)}
			data-orientation={orientation}
		>
			<Icon
				icon='ChevronBackOutline'
				size={18}
				decorative
			/>
		</span>
	);
}

export function DatePicker({
	id,
	value,
	onValueChange,
	placeholder,
	calendarLabel,
	minDate,
	disabled = false,
	hasError = false,
	className,
	'aria-describedby': ariaDescribedBy,
	'aria-invalid': ariaInvalid,
}: DatePickerProps) {
	const locale = useLocale();
	const generatedId = useId();
	const rootRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const [isOpen, setIsOpen] = useState(false);
	const [isPopoverMounted, setIsPopoverMounted] = useState(false);
	const [defaultMinDate] = useState(() => startOfDay(new Date()));
	const selected = parseCalendarValue(value);
	const resolvedMinDate = startOfDay(minDate ?? defaultMinDate);
	const pickerId = id ?? `date-picker-${generatedId}`;
	const dialogId = `${pickerId}-calendar`;
	const isInvalid = hasError || ariaInvalid === true || ariaInvalid === 'true';
	const dayPickerLocale = calendarLocales[locale === 'ru' ? 'ru' : 'en'];

	useEffect(() => {
		function handlePointerDown(event: PointerEvent) {
			if (isOpen && !rootRef.current?.contains(event.target as Node)) {
				setIsOpen(false);
			}
		}

		function handleKeyDown(event: KeyboardEvent) {
			if (!isOpen || event.key !== 'Escape') return;

			event.preventDefault();
			setIsOpen(false);
			triggerRef.current?.focus();
		}

		document.addEventListener('pointerdown', handlePointerDown);
		document.addEventListener('keydown', handleKeyDown);

		return () => {
			document.removeEventListener('pointerdown', handlePointerDown);
			document.removeEventListener('keydown', handleKeyDown);
		};
	}, [isOpen]);

	useEffect(() => {
		let unmountTimer: number | undefined;

		if (!isOpen && isPopoverMounted) {
			unmountTimer = window.setTimeout(() => {
				setIsPopoverMounted(false);
			}, POPOVER_ANIMATION_DURATION_MS);
		}

		return () => {
			if (unmountTimer !== undefined) window.clearTimeout(unmountTimer);
		};
	}, [isOpen, isPopoverMounted]);

	function openPopover() {
		setIsPopoverMounted(true);
		setIsOpen(true);
	}

	function closePopover() {
		setIsOpen(false);
	}

	function togglePopover() {
		if (isOpen) closePopover();
		else openPopover();
	}

	function handleSelect(date: Date | undefined) {
		if (!date) return;

		onValueChange(format(date, 'yyyy-MM-dd'));
		closePopover();
		triggerRef.current?.focus();
	}

	function handlePopoverAnimationEnd() {
		if (!isOpen) setIsPopoverMounted(false);
	}

	return (
		<div
			ref={rootRef}
			className={clsx(styles.root, className)}
		>
			<button
				id={pickerId}
				ref={triggerRef}
				type='button'
				className={styles.trigger}
				disabled={disabled}
				aria-haspopup='dialog'
				aria-expanded={isOpen}
				aria-controls={isPopoverMounted ? dialogId : undefined}
				aria-describedby={ariaDescribedBy}
				aria-invalid={isInvalid || undefined}
				data-invalid={isInvalid || undefined}
				data-placeholder={!selected || undefined}
				onClick={togglePopover}
			>
				<span>{selected ? formatDate(selected, 'long', locale) : placeholder}</span>
				<span className={styles.triggerIcon}>
					<Icon
						icon='CaretDownOutline'
						size={18}
						decorative
					/>
				</span>
			</button>

			{isPopoverMounted ? (
				<div
					className={styles.popover}
					data-state={isOpen ? 'open' : 'closed'}
					onAnimationEnd={handlePopoverAnimationEnd}
				>
					<DayPicker
						id={dialogId}
						mode='single'
						role='dialog'
						aria-label={calendarLabel}
						autoFocus
						navLayout='around'
						locale={dayPickerLocale}
						{...(selected ? { selected } : {})}
						defaultMonth={selected ?? resolvedMinDate}
						startMonth={startOfMonth(resolvedMinDate)}
						disabled={{ before: resolvedMinDate }}
						components={{ Chevron: CalendarChevron }}
						classNames={{
							root: styles.calendar,
							months: styles.months,
							month: styles.month,
							month_caption: styles.monthCaption,
							caption_label: styles.captionLabel,
							button_previous: styles.navigationButton,
							button_next: styles.navigationButton,
							month_grid: styles.monthGrid,
							weekdays: styles.weekdays,
							weekday: styles.weekday,
							week: styles.week,
							day: styles.day,
							day_button: styles.dayButton,
							today: styles.today,
							outside: styles.outside,
							hidden: styles.hidden,
							disabled: styles.dayDisabled,
							selected: styles.selected,
						}}
						onSelect={handleSelect}
					/>
				</div>
			) : null}
		</div>
	);
}
