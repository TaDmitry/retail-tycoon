import type { Game } from '@retail-tycoon/game-core';
import clsx from 'clsx';

import styles from './scene.module.scss';

export interface SceneShop {
	id: number;
	stocked: number;
	customers: number;
	delivery?: boolean;
	outage?: boolean;
}

interface BuildingProps {
	shop: SceneShop;
	active: boolean;
	x: number;
	y: number;
	scale: number;
}

const cartons = ['#e2b145', '#cf7153', '#79ad90', '#f3d9a0', '#bed8e1', '#de977c'];
const coats = ['#e3a84d', '#63a899', '#d07863', '#c5d4dd', '#e1c292'];

function Crates({ count, full }: { count: number; full: boolean }) {
	return (
		<g>
			{Array.from({ length: Math.min(full ? 12 : 8, count) }, (_, index) => {
				const columns = full ? 6 : 4;
				const x = 27 + (index % columns) * 25;
				const y = (index < columns ? 90 : 120) + (index % 2 ? 1 : 0);
				return (
					<g key={index}>
						<rect
							x={x}
							y={y}
							width='16'
							height='22'
							rx='2'
							fill={cartons[index % cartons.length]}
						/>
						<path
							d={`M${String(x + 3)} ${String(y + 6)}h10m-8 9h6`}
							stroke='#263b3a'
							strokeOpacity='.55'
							strokeWidth='1.5'
						/>
					</g>
				);
			})}
		</g>
	);
}

function Delivery({ x, y }: { x: number; y: number }) {
	return (
		<g
			className={styles.arrival}
			transform={`translate(${String(x)} ${String(y)})`}
		>
			<path
				d='M0 10 19 2l28 8-18 9z'
				fill='#eaca8a'
			/>
			<path
				d='M0 10v24l29 10V19z'
				fill='#be885a'
			/>
			<path
				d='M29 19v25l18-12V10z'
				fill='#9c6848'
			/>
			<path
				d='m10 7 30 8v9l-5 3v-9L6 11z'
				fill='#f5ddaa'
			/>
			<path
				d='m7 29 14 5'
				stroke='#553d34'
				strokeWidth='2'
			/>
		</g>
	);
}

function NumberSign({
	shop,
	active,
	x,
	y,
}: {
	shop: SceneShop;
	active: boolean;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${String(x)} ${String(y)})`}>
			<rect
				x='0'
				y='0'
				width='48'
				height='32'
				rx='6'
				fill={active ? '#f3bd59' : '#35494a'}
			/>
			<circle
				cx='7'
				cy='7'
				r='1.5'
				fill={active ? '#61412e' : '#d8caba'}
			/>
			<circle
				cx='41'
				cy='7'
				r='1.5'
				fill={active ? '#61412e' : '#d8caba'}
			/>
			<text
				x='24'
				y='22'
				fill={active ? '#253338' : '#fff2d6'}
				textAnchor='middle'
				fontFamily='system-ui'
				fontSize='16'
				fontWeight='700'
			>
				{String(shop.id).padStart(2, '0')}
			</text>
		</g>
	);
}

function Kiosk({ shop, active, x, y, scale }: BuildingProps) {
	return (
		<g transform={`translate(${String(x)} ${String(y)}) scale(${String(scale)})`}>
			<path
				d='M-37 226 194 204l88 26-82 37-236-15z'
				fill='#172828'
				opacity='.32'
			/>
			<path
				d='M182 54 231 28v170l-49 35z'
				fill='#875c4e'
				stroke='#263536'
				strokeWidth='4'
			/>
			<path
				d='M182 151 231 124v74l-49 35z'
				fill='#60473f'
			/>
			<rect
				x='-4'
				y='48'
				width='189'
				height='185'
				rx='3'
				fill='#e0b98a'
				stroke='#283536'
				strokeWidth='4'
			/>
			<rect
				x='15'
				y='77'
				width='151'
				height='93'
				rx='3'
				fill={shop.outage ? '#272d35' : '#344747'}
				stroke='#273635'
				strokeWidth='4'
			/>
			<path
				d='M22 113h138m-138 31h138'
				stroke='#b4825e'
				strokeWidth='4'
			/>
			<Crates
				count={shop.stocked}
				full={false}
			/>
			<path
				d='M-9 172h203v13H-9z'
				fill='#855947'
				stroke='#273635'
				strokeWidth='3'
			/>
			<path
				d='M-3 184h188v49H-3z'
				fill='#596c58'
			/>
			<path
				d='M4 195h173m-173 16h173m-132-26v47m46-47v47m46-47v47'
				stroke='#354b46'
				strokeWidth='2'
			/>
			<path
				d='M-23 47 35 17l202 4-51 30z'
				fill='#e2a55d'
				stroke='#253536'
				strokeWidth='4'
			/>
			<path
				d='M-23 47h209v32H-23z'
				fill='#f3d3a0'
				stroke='#253536'
				strokeWidth='4'
			/>
			{[0, 2, 4, 6].map((index) => (
				<path
					key={index}
					d={`M${String(index * 29 - 20)} 50h27v25h-27z`}
					fill='#b45743'
				/>
			))}
			<path
				d='M186 49 237 21v30l-51 28z'
				fill='#a54d42'
				stroke='#253536'
				strokeWidth='4'
			/>
			<NumberSign
				shop={shop}
				active={active}
				x={61}
				y={188}
			/>
			{shop.delivery && (
				<Delivery
					x={-47}
					y={195}
				/>
			)}
		</g>
	);
}

function Shop({ shop, active, x, y, scale }: BuildingProps) {
	const second = shop.id === 2;
	const facade = second ? '#b46650' : '#4d8279';
	const fascia = second ? '#874b44' : '#38655e';
	return (
		<g transform={`translate(${String(x)} ${String(y)}) scale(${String(scale)})`}>
			<path
				d='M-35 236 290 217l94 29-94 40-329-20z'
				fill='#172828'
				opacity='.32'
			/>
			<path
				d='M-1 43 66 10h302l-64 35z'
				fill='#9fa99b'
				stroke='#273637'
				strokeWidth='4'
			/>
			<path
				d='M304 45 368 10v180l-64 46z'
				fill={fascia}
				stroke='#273637'
				strokeWidth='4'
			/>
			<path
				d='M-1 43h305v193H-1z'
				fill={facade}
				stroke='#273637'
				strokeWidth='4'
			/>
			<path
				d='M9 44h284v35H9z'
				fill={fascia}
			/>
			<path
				d='M17 49h268v22H17z'
				fill='#ecd7ab'
			/>
			<path
				d='M33 60h56m13 0h98m14 0h56'
				stroke={fascia}
				strokeWidth='3'
			/>
			<rect
				x='13'
				y='84'
				width='174'
				height='89'
				rx='2'
				fill={shop.outage ? '#272d35' : '#2a4849'}
				stroke='#f1dcad'
				strokeWidth='4'
			/>
			<path
				d='M21 113h160m-160 30h160'
				stroke='#b99c70'
				strokeWidth='3'
			/>
			<Crates
				count={shop.stocked}
				full
			/>
			<path
				d='M68 87v82m61-82v82'
				stroke='#d7e5d6'
				strokeOpacity='.5'
				strokeWidth='2'
			/>
			<path
				d='M211 83h73v93h-73z'
				fill={shop.outage ? '#272d35' : '#376064'}
				stroke='#e8cd9f'
				strokeWidth='4'
			/>
			<path
				d='M225 178v54m26-56v56m-38-105h68m-34-40v89'
				stroke='#e1c99d'
				strokeWidth='3'
			/>
			<path
				d='M-11 173h203v13H-11z'
				fill='#e5b66f'
				stroke='#273637'
				strokeWidth='3'
			/>
			<path
				d='M10 202h177m-177 15h177M27 185v47m65-47v47m65-47v47'
				stroke={fascia}
				strokeWidth='3'
			/>
			<path
				d='m321 95 35-20v59l-35 20z'
				fill='#7c9d96'
				stroke='#273637'
				strokeWidth='4'
			/>
			<path
				d='M-2 235h329v10H-2z'
				fill='#e7c093'
				stroke='#273637'
				strokeWidth='4'
			/>
			<NumberSign
				shop={shop}
				active={active}
				x={121}
				y={194}
			/>
			{shop.delivery && (
				<Delivery
					x={-40}
					y={201}
				/>
			)}
		</g>
	);
}

function Person({ index, x, y }: { index: number; x: number; y: number }) {
	const color = coats[index % coats.length];
	return (
		<g transform={`translate(${String(x)} ${String(y)})`}>
			<g className={styles.customer}>
				<ellipse
					cx='3'
					cy='32'
					rx='12'
					ry='4'
					fill='#172828'
					opacity='.32'
				/>
				<path
					d='M-4 16v15m8-15v15'
					stroke='#273538'
					strokeWidth='4'
					strokeLinecap='round'
				/>
				<path
					d='M-8 19V8a7 7 0 0 1 14 0v11z'
					fill={color}
					stroke='#273538'
					strokeWidth='2'
				/>
				<circle
					cy='-4'
					r='5'
					fill={index % 2 ? '#ba855d' : '#edc098'}
					stroke='#273538'
					strokeWidth='2'
				/>
				<path
					d='M-5-5h10M12 13v10'
					stroke='#273538'
					strokeWidth='2'
					strokeLinecap='round'
				/>
				{index % 3 === 0 && (
					<rect
						x='8'
						y='17'
						width='11'
						height='10'
						rx='1'
						fill='#dfbb81'
					/>
				)}
			</g>
		</g>
	);
}

function Tree({ x, y, scale }: { x: number; y: number; scale: number }) {
	return (
		<g transform={`translate(${String(x)} ${String(y)}) scale(${String(scale)})`}>
			<path
				d='M0 0v65'
				stroke='#514e3f'
				strokeWidth='8'
				strokeLinecap='round'
			/>
			<path
				d='M-28 23a23 23 0 0 1 9-23 20 20 0 0 1 41 2 19 19 0 0 1 9 25c-2 18-59 15-59-4z'
				fill='#5d8470'
				stroke='#364d47'
				strokeWidth='3'
			/>
			<path
				d='M-8 15 0 25l12-12m-12 12v14'
				stroke='#3d6658'
				strokeWidth='3'
				strokeLinecap='round'
			/>
		</g>
	);
}

/** Original hand-drawn vector geometry for Retail Tycoon; no imported illustrations. */
export function StoreScene({
	stage,
	shops,
	selected = 1,
	compact = false,
}: {
	stage: Game['stage'];
	shops: readonly SceneShop[];
	selected?: number;
	compact?: boolean;
}) {
	const primary = shops[0] ?? { id: 1, stocked: 0, customers: 0 };
	const second = shops[1] ?? { id: 2, stocked: 0, customers: 0 };
	const chain = stage === 'chain';
	const visibleShops = chain ? [primary, second] : [primary];
	return (
		<svg
			className={clsx(styles.art, compact && styles.compact)}
			viewBox='0 0 800 454'
			aria-hidden='true'
			focusable='false'
		>
			<rect
				width='800'
				height='454'
				fill='#213e45'
			/>
			<path
				d='M0 139 181 112l208 18 165-18 246 20v161H0z'
				fill='#34575b'
			/>
			<circle
				cx='642'
				cy='108'
				r='63'
				fill='#e9b96f'
			/>
			<path
				d='M0 245v-53h74v-37h58v62h36v-30h84v33h48v-44h68v21h62v-43h47v24h31v39h52v-18h63v32h59v-48h61v24h57v86H0z'
				fill='#456969'
			/>
			<path
				d='M0 271h800v52l-800 30z'
				fill='#627c6f'
			/>
			<path
				d='M0 342 800 287v72L0 419z'
				fill='#d5b38c'
			/>
			<path
				d='M0 419 800 359v95H0z'
				fill='#32464b'
			/>
			<path
				d='M0 419 800 359'
				stroke='#ecce9b'
				strokeWidth='6'
			/>
			<path
				d='m0 445 800-55'
				stroke='#c0ae88'
				strokeWidth='3'
				strokeDasharray='24 17'
			/>
			<path
				d='m110 414 83 40m-36-44 83 44m-36-48 83 48m-37-52 83 52'
				stroke='#dcceaa'
				strokeOpacity='.74'
				strokeWidth='5'
			/>
			<Tree
				x={67}
				y={236}
				scale={1.07}
			/>
			<Tree
				x={732}
				y={227}
				scale={0.88}
			/>
			{stage === 'kiosk' ? (
				<Kiosk
					shop={primary}
					active={selected === primary.id}
					x={250}
					y={103}
					scale={1.1}
				/>
			) : (
				<Shop
					shop={primary}
					active={selected === primary.id}
					x={chain ? 75 : 184}
					y={chain ? 127 : 78}
					scale={chain ? 0.82 : 1.07}
				/>
			)}
			{chain && (
				<Shop
					shop={second}
					active={selected === second.id}
					x={410}
					y={107}
					scale={0.78}
				/>
			)}
			{!compact &&
				visibleShops.map((shop, branch) => (
					<g key={shop.id}>
						{Array.from({ length: Math.min(chain ? 5 : 8, shop.customers) }, (_, index) => (
							<Person
								key={index}
								index={index + branch}
								x={(chain ? 122 + branch * 327 : 180) + index * 37}
								y={(chain && branch ? 304 : 327) + (index % 2) * 10}
							/>
						))}
					</g>
				))}
			<path
				d='M37 340v-37m0 0 11-7v22l-11 4m2-11h6m-6 4h6M764 302v-31m0 0 10-6v19l-10 7'
				stroke='#3e4b47'
				strokeWidth='3'
				strokeLinecap='round'
				strokeLinejoin='round'
			/>
		</svg>
	);
}
