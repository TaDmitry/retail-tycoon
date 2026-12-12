import { failure, forward } from '../../bridge';
const GET_OPERATIONS = new Set(['session', 'account']);
const POST_OPERATIONS = new Set(['register', 'login', 'logout']);
export async function GET(request: Request, context: RouteContext<'/api/auth/[operation]'>) {
	const { operation } = await context.params;
	return GET_OPERATIONS.has(operation)
		? forward(request, '/internal/auth/' + operation, false)
		: failure(404, 'NOT_FOUND');
}

export async function POST(request: Request, context: RouteContext<'/api/auth/[operation]'>) {
	const { operation } = await context.params;
	return POST_OPERATIONS.has(operation)
		? forward(request, '/internal/auth/' + operation, true)
		: failure(404, 'NOT_FOUND');
}
