import { createServer } from 'node:http';
import { createApp } from './app.ts';

const handle = createApp();

const server = createServer(async (request, response) => {
	const send = (status: number, body: unknown) => {
		response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
		response.end(JSON.stringify(body));
	};

	try {
		const [path, query] = (request.url ?? '/').split('?', 2);
		if (path !== '/') return send(404, { error: 'Not found' });
		if (request.method !== 'GET' && request.method !== 'HEAD') return send(405, { error: 'Method not allowed' });
		const { status, body } = await handle(new URLSearchParams(query));
		send(status, body);
	} catch (error) {
		console.error('Unexpected error:', error);
		send(500, { error: 'Internal error' });
	}
});

const port = Number(process.env.PORT ?? 8080);
server.listen(port, () => console.log(`Listening on port ${port}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
