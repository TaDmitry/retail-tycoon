import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

import type { NextFunction, Request, Response } from 'express';

export interface RequestContext {
	requestId: string;
}
export const requestContext = new AsyncLocalStorage<RequestContext>();
export function requestIdFor(value: string | string[] | undefined): string {
	return typeof value === 'string' &&
		/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(value)
		? value.toLowerCase()
		: randomUUID();
}
export function contextMiddleware(request: Request, response: Response, next: NextFunction): void {
	const requestId = requestIdFor(request.headers['x-request-id']);
	response.setHeader('X-Request-ID', requestId);
	requestContext.run({ requestId }, next);
}
