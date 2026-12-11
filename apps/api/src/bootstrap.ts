import 'reflect-metadata';

import { performance } from 'node:perf_hooks';

import { NestApplicationContextOptions } from '@nestjs/common/interfaces/nest-application-context-options.interface.js';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { json } from 'express';
import helmet from 'helmet';

import { AppModule } from './app.module.js';
import type { AuthConfig } from './modules/auth/auth-config.js';
import type { Database } from './platform/database/database.js';
import { TransportErrorFilter } from './platform/errors/transport-error.js';
import { PlatformLogger } from './platform/observability/platform-logger.js';
import { contextMiddleware, requestContext } from './platform/observability/request-context.js';

export async function createApplication(
	db: Database,
	auth: AuthConfig,
	logger = new PlatformLogger()
): Promise<NestExpressApplication> {
	const app = await NestFactory.create<NestExpressApplication>(
		AppModule.configure(db, auth),
		Object.assign(new NestApplicationContextOptions(), {
			logger,
			bodyParser: false,
			abortOnError: false,
		})
	);
	app.set('trust proxy', false);
	app.disable('x-powered-by');
	app.use(contextMiddleware);
	app.use((request: Request, response: Response, next: NextFunction) => {
		const start = performance.now();
		const context = requestContext.getStore();
		response.on('finish', () => {
			const route: unknown = request.route;
			const template =
				typeof route === 'object' &&
				route !== null &&
				'path' in route &&
				typeof route.path === 'string'
					? route.path
					: '<unmatched>';
			logger.request(
				template,
				response.statusCode,
				Math.round(performance.now() - start),
				context?.requestId
			);
		});
		response.setHeader('Cache-Control', 'no-store');
		next();
	});
	app.use(helmet());
	app.use(json({ limit: '64kb', inflate: false }));
	app.useGlobalFilters(new TransportErrorFilter(logger));
	app.enableShutdownHooks(['SIGINT', 'SIGTERM']);
	return app;
}
