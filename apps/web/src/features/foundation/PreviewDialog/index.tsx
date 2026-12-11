'use client';

import { useId, useState } from 'react';

import { Button, Icon, Modal } from '@/shared/ui';

import styles from './preview.module.scss';

export function PreviewDialog({
	title,
	description,
	close,
}: {
	title: string;
	description: string;
	close: string;
}) {
	const [open, setOpen] = useState(false);
	const id = useId();

	return (
		<>
			<Button
				className={styles.trigger}
				text={title}
				onClick={() => {
					setOpen(true);
				}}
				aria-haspopup='dialog'
			/>
			{open && (
				<Modal
					aria-labelledby={id}
					setIsModalOpened={setOpen}
					withBackground
				>
					<div className={styles.content}>
						<h2 id={id}>{title}</h2>
						<p>{description}</p>
						<Button
							text={close}
							onClick={() => {
								setOpen(false);
							}}
							icon={
								<Icon
									icon='CloseOutline'
									decorative
								/>
							}
						/>
					</div>
				</Modal>
			)}
		</>
	);
}
