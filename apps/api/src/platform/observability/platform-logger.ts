import { ConsoleLogger } from '@nestjs/common';

import { requestContext } from './request-context.js';

export class PlatformLogger extends ConsoleLogger {
	constructor() {
		super('API', { json: true, colors: false });
	}

	operational(code: string): void {
		this.error({
			event: 'operational_failure',
			code,
			requestId: requestContext.getStore()?.requestId,
		});
	}

	request(route: string, status: number, durationMs: number, requestId?: string): void {
		this.log({ event: 'http_request', route, status, durationMs, requestId });
	}
}
