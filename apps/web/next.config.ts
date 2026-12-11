import path from 'node:path';

import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/shared/config/i18n/request.ts');

export default withNextIntl({
	poweredByHeader: false,
	turbopack: { rules: { '*.svg': { loaders: ['@svgr/webpack'], as: '*.js' } } },
	outputFileTracingRoot: path.resolve(import.meta.dirname, '../..'),
	experimental: { agentUpgrade: false },
} satisfies NextConfig);
