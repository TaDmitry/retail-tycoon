import { Controller, Get, Inject } from '@nestjs/common';

import { checkDatabase, DATABASE, type Database } from '../database/database.js';

@Controller('health')
export class HealthController {
	constructor(@Inject(DATABASE) private readonly db: Database) {}

	@Get('live')
	live() {
		return { status: 'ok' };
	}

	@Get('ready')
	async ready() {
		await checkDatabase(this.db);
		return { status: 'ok' };
	}
}
