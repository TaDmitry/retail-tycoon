import '@testing-library/jest-dom/vitest';

import { cleanup } from '@testing-library/react';
import type { SVGProps } from 'react';
import { afterEach, vi } from 'vitest';

vi.mock('@/shared/assets/iconMap', () => {
	const Svg = (props: SVGProps<SVGSVGElement>) => <svg {...props} />;
	return {
		iconMap: {
			CaretDownOutline: Svg,
			Checkmark: Svg,
			ChevronBackOutline: Svg,
			CloseOutline: Svg,
			EyeOffOutline: Svg,
			EyeOutline: Svg,
			FlashOutline: Svg,
			InfoCircle: Svg,
			SparklesOutline: Svg,
		},
	};
});

afterEach(cleanup);
