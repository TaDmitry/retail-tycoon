import CaretDownOutline from './svgs/caret-down-outline.svg?component';
import Checkmark from './svgs/checkmark.svg?component';
import ChevronBackOutline from './svgs/chevron-back-outline.svg?component';
import CloseOutline from './svgs/close-outline.svg?component';
import EyeOffOutline from './svgs/eye-off-outline.svg?component';
import EyeOutline from './svgs/eye-outline.svg?component';
import FlashOutline from './svgs/flash-outline.svg?component';
import InfoCircle from './svgs/info-circle.svg?component';
import SparklesOutline from './svgs/sparkles-outline.svg?component';
export const iconMap = {
	CaretDownOutline,
	Checkmark,
	ChevronBackOutline,
	CloseOutline,
	EyeOffOutline,
	EyeOutline,
	FlashOutline,
	InfoCircle,
	SparklesOutline,
};
export type IconName = keyof typeof iconMap;
