import { type DynamicModule, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';

import { AuthController } from './modules/auth/auth.controller.js';
import { AuthService } from './modules/auth/auth.service.js';
import { AUTH_CONFIG, type AuthConfig } from './modules/auth/auth-config.js';
import { GameController } from './modules/game/game.controller.js';
import { DATABASE, type Database } from './platform/database/database.js';
import { HealthController } from './platform/health/health.controller.js';

@Module({ controllers: [HealthController, AuthController, GameController] })
export class AppModule implements OnApplicationShutdown {
	constructor(@Inject(DATABASE) private readonly db: Database) {}

	static configure(db: Database, auth: AuthConfig): DynamicModule {
		return {
			module: AppModule,
			providers: [
				{ provide: DATABASE, useValue: db },
				{ provide: AUTH_CONFIG, useValue: auth },
				AuthService,
			],
		};
	}

	async onApplicationShutdown(): Promise<void> {
		await this.db.destroy();
	}
}
