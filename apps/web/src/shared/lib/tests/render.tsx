import { render as renderView, type RenderOptions } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement, ReactNode } from 'react';

export { act, fireEvent, screen, waitFor, within } from '@testing-library/react';

export function render(
	view: ReactElement,
	{ locale = 'en', ...options }: Omit<RenderOptions, 'wrapper'> & { locale?: string } = {}
) {
	function Wrapper({ children }: { children: ReactNode }) {
		return (
			<NextIntlClientProvider
				locale={locale}
				timeZone='UTC'
				messages={{}}
			>
				{children}
			</NextIntlClientProvider>
		);
	}

	return renderView(view, { ...options, wrapper: Wrapper });
}
