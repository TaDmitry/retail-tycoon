import { setTimeout } from 'node:timers/promises';

const port = process.env.API_PORT ?? '4100';
if (!/^\d{1,5}$/u.test(port) || Number(port) < 1 || Number(port) > 65_535) {
	throw new Error('API_PORT в конфигурации Web должен быть целым числом от 1 до 65535.');
}

const apiOrigin = 'http://127.0.0.1:' + String(Number(port));
console.log('Ждём запуска API на ' + apiOrigin);

const deadline = performance.now() + 60_000;
while (true) {
	const apiIsListening = await fetch(apiOrigin + '/health/live', {
		redirect: 'error',
		signal: AbortSignal.timeout(1_000),
	})
		.then(async (response) => response.ok && (await response.json())?.status === 'ok')
		.catch(() => false);
	if (apiIsListening) break;

	if (performance.now() >= deadline) {
		throw new Error(
			'API не ответил на ' + apiOrigin + '/health/live. Проверьте лог Nest и API_PORT в Web и API.'
		);
	}
	await setTimeout(250);
}
