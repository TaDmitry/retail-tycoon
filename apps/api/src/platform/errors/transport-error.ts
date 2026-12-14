import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from '@nestjs/common';
import type { Failure } from '@retail-tycoon/game-core';
import type { Response } from 'express';

import type { PlatformLogger } from '../observability/platform-logger.js';
import { requestContext, requestIdFor } from '../observability/request-context.js';

export class DatabaseUnavailableError extends Error {}

export class GameRejection extends HttpException {
	constructor(readonly code: Failure) {
		super('Game command rejected', code === 'changed' ? 412 : 422);
	}
}
const errors: Record<number, readonly [string, string]> = {
	400: ['INVALID_REQUEST', 'Invalid request'],
	401: ['UNAUTHORIZED', 'Authentication failed'],
	403: ['FORBIDDEN', 'Request forbidden'],
	412: ['STALE_GAME', 'Saved game changed'],
	409: ['REGISTRATION_FAILED', 'Registration failed'],
	422: ['GAME_REJECTED', 'Game command rejected'],
	429: ['RATE_LIMITED', 'Too many requests'],
	404: ['NOT_FOUND', 'Resource not found'],
	413: ['PAYLOAD_TOO_LARGE', 'Payload too large'],
	415: ['UNSUPPORTED_MEDIA_TYPE', 'Unsupported media type'],
	503: ['INFRASTRUCTURE_UNAVAILABLE', 'Infrastructure unavailable'],
};

function statusFor(error: unknown): number {
	if (error instanceof DatabaseUnavailableError) return 503;
	if (error instanceof HttpException) return error.getStatus();
	if (typeof error === 'object' && error !== null && 'type' in error) {
		if (error.type === 'entity.too.large') return 413;
		if (error.type === 'entity.parse.failed') return 400;
		if (error.type === 'encoding.unsupported' || error.type === 'charset.unsupported') return 415;
	}
	return 500;
}

@Catch()
export class TransportErrorFilter implements ExceptionFilter {
	constructor(private readonly logger: PlatformLogger) {}

	catch(error: unknown, host: ArgumentsHost): void {
		const response = host.switchToHttp().getResponse<Response>();
		const requestId = requestContext.getStore()?.requestId ?? requestIdFor(undefined);
		const status = statusFor(error);
		const [code, message] =
			errors[status] ??
			(status < 500
				? ['REQUEST_FAILED', 'Request failed']
				: ['INTERNAL_ERROR', 'Internal server error']);
		if (status >= 500) this.logger.operational(code);
		if (!response.headersSent)
			response.status(status).json({
				code: error instanceof GameRejection && status === 422 ? error.code : code,
				message,
				requestId,
			});
	}
}
