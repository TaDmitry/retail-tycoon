import { Body, Controller, Get, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';

import { AuthService } from './auth.service.js';

@Controller('internal/auth')
export class AuthController {
	constructor(private readonly auth: AuthService) {}

	@Get('session')
	async session(@Req() request: Request) {
		this.auth.assertBridge(request.get('x-auth-bridge'));
		return { user: await this.auth.viewer(request.headers.cookie) };
	}

	@Get('account')
	async account(@Req() request: Request) {
		this.auth.assertBridge(request.get('x-auth-bridge'));
		const { email, emailVerified } = await this.auth.requireOwner(request.headers.cookie);
		return { user: { email, emailVerified } };
	}

	@Post('register')
	register(
		@Req() request: Request,
		@Body() body: unknown,
		@Res({ passthrough: true }) response: Response
	) {
		return this.credentials('register', request, body, response);
	}

	@Post('login')
	login(
		@Req() request: Request,
		@Body() body: unknown,
		@Res({ passthrough: true }) response: Response
	) {
		return this.credentials('login', request, body, response);
	}

	@Post('logout')
	async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
		this.assertMutation(request);
		await this.auth.logout(request.headers.cookie);
		response.setHeader('Set-Cookie', this.auth.clearCookie());
		return { user: null };
	}

	private assertMutation(request: Request) {
		this.auth.assertBridge(request.get('x-auth-bridge'));
		this.auth.assertMutation(request.get('origin'), request.get('content-type'));
	}

	private async credentials(
		operation: 'register' | 'login',
		request: Request,
		body: unknown,
		response: Response
	) {
		this.assertMutation(request);
		const { user, cookie } = await this.auth.credentials(operation, body);
		response.setHeader('Set-Cookie', cookie);
		return { user };
	}
}
