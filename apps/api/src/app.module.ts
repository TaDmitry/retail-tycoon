import { type DynamicModule, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';

import { DATABASE, type Database } from './platform/database/database.js';
import { HealthController } from './platform/health/health.controller.js';

@Module({ controllers: [HealthController] })
export class AppModule implements OnApplicationShutdown {
	constructor(@Inject(DATABASE) private readonly db: Database) {}

	static configure(db: Database): DynamicModule {
		return { module: AppModule, providers: [{ provide: DATABASE, useValue: db }] };
	}

	async onApplicationShutdown(): Promise<void> {
		await this.db.destroy();
	}
}
