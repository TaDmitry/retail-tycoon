declare module '*.svg?component' {
	import type { FC, SVGProps } from 'react';
	const component: FC<SVGProps<SVGSVGElement>>;
	export default component;
}
