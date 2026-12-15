import { forward } from '../../../bridge';

export function GET(request: Request) {
	return forward(request, '/api/v1/game/finance' + new URL(request.url).search, false);
}
