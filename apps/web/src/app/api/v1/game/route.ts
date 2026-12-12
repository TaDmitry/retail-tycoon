import { forward } from '../../bridge';

export function GET(request: Request) {
	return forward(request, '/api/v1/game', false);
}
export function POST(request: Request) {
	return forward(request, '/api/v1/game', true);
}
