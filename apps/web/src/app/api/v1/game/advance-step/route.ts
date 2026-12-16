import { forward } from '../../../bridge';

export function POST(request: Request) {
	return forward(request, '/api/v1/game/advance-step', true);
}
