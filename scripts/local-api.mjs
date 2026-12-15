import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer } from 'ws';

const port = Number(process.env.AGORA_API_PORT || 8787);
const apiOrigin = `http://127.0.0.1:${port}`;
const localhostOrigin = `http://localhost:${port}`;
const allowedOrigins = new Set([apiOrigin, localhostOrigin]);
const maxBodyBytes = 25_000_000;

function resolveLocalRequestUrl(requestTarget) {
  if (typeof requestTarget !== 'string' || !requestTarget.startsWith('/')) return null;
  try {
    const resolved = new URL(requestTarget, apiOrigin);
    return resolved.origin === apiOrigin ? resolved : null;
  } catch {
    return null;
  }
}

function rejectUpgrade(socket, status = 403) {
  const message = status === 400 ? 'Bad Request' : 'Forbidden';
  socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

function isViteModuleRequest(pathname) {
  return (
    pathname.startsWith('/@') ||
    pathname.startsWith('/src/') ||
    pathname.startsWith('/node_modules/') ||
    pathname.endsWith('.tsx') ||
    pathname.endsWith('.ts')
  );
}

const publicStaticMimeTypes = new Map([
  ['.webp', 'image/webp'],
  ['.svg', 'image/svg+xml'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'application/javascript; charset=utf-8'],
  ['.png', 'image/png'],
]);

const server = createServer();

const vite = await createViteServer({
  configFile: path.resolve('apps/web/vite.config.ts'),
  appType: 'custom',
  logLevel: 'warn',
  server: {
    middlewareMode: true,
    hmr: { server },
  },
});

const { createAgoraWorkerApp, createLocalCloudflareEnv } = await vite.ssrLoadModule(
  path.resolve('apps/worker/src/index.ts'),
);
const env = {
  ...createLocalCloudflareEnv({
    persistDir: path.resolve('.agora-local'),
    adminToken: process.env.AGORA_ADMIN_TOKEN || 'agora-admin-secret-token',
  }),
  VITE_DEV_CLIENT_ENTRY: '/src/entry-client.tsx',
};
const app = createAgoraWorkerApp({
  adminToken: env.ADMIN_TOKEN,
  allowedOrigins: Array.from(allowedOrigins),
});
const sockets = new WebSocketServer({ noServer: true });

server.on('request', async (incoming, outgoing) => {
  try {
    const requestUrl = resolveLocalRequestUrl(incoming.url);
    if (!requestUrl) {
      outgoing.writeHead(400, { 'Content-Type': 'application/json' });
      outgoing.end(JSON.stringify({ error: 'Invalid local request URL' }));
      return;
    }

    if (isViteModuleRequest(requestUrl.pathname)) {
      vite.middlewares(incoming, outgoing);
      return;
    }

    if (
      (incoming.method === 'GET' || incoming.method === 'HEAD') &&
      (requestUrl.pathname === '/favicon.svg' ||
        (requestUrl.pathname.startsWith('/assets/') &&
          requestUrl.pathname !== '/assets/agora-reveal-plugin.js'))
    ) {
      const ext = path.extname(requestUrl.pathname);
      const mimeType = publicStaticMimeTypes.get(ext);
      if (mimeType) {
        try {
          const publicDir = path.resolve('apps/worker/public');
          const resolvedAsset = path.resolve(publicDir, `.${requestUrl.pathname}`);
          if (resolvedAsset.startsWith(publicDir)) {
            const bytes = await readFile(resolvedAsset);
            outgoing.writeHead(200, {
              'Content-Type': mimeType,
              'Content-Length': bytes.length,
              'X-Content-Type-Options': 'nosniff',
            });
            outgoing.end(incoming.method === 'HEAD' ? undefined : bytes);
            return;
          }
        } catch {
          // Fall through to Worker if asset file does not exist on disk
        }
      }
    }

    const chunks = [];
    let bodySize = 0;
    let tooLarge = false;
    for await (const chunk of incoming) {
      bodySize += chunk.length;
      if (bodySize > maxBodyBytes) {
        tooLarge = true;
        chunks.length = 0;
      } else if (!tooLarge) {
        chunks.push(chunk);
      }
    }
    if (tooLarge) {
      outgoing.writeHead(413, { 'Content-Type': 'application/json' });
      outgoing.end(JSON.stringify({ error: 'Request body too large' }));
      return;
    }
    const body = Buffer.concat(chunks);
    const request = new Request(requestUrl, {
      method: incoming.method,
      headers: incoming.headers,
      ...(body.length ? { body, duplex: 'half' } : {}),
    });
    if (incoming.method === 'GET') {
      const ssrEntry = await vite.ssrLoadModule(path.resolve('apps/web/src/entry-server.tsx'));
      globalThis.__AGORA_DEV_RENDER_HTML__ = ssrEntry.renderAgoraPageHtml;
    }
    const response = await app.fetch(request, env);
    const contentType = response.headers.get('content-type') || '';
    const shouldTransformHtml =
      contentType.includes('text/html') &&
      !requestUrl.pathname.startsWith('/deck/') &&
      !requestUrl.pathname.startsWith('/p/') &&
      requestUrl.searchParams.get('fragment') !== '1';

    if (shouldTransformHtml) {
      const rawHtml = await response.text();
      const transformed = await vite.transformIndexHtml(requestUrl.pathname, rawHtml);
      const { 'content-length': _ignoredLength, ...headers } = Object.fromEntries(response.headers);
      outgoing.writeHead(response.status, headers);
      outgoing.end(transformed);
      return;
    }

    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error('Local API error:', error);
    outgoing.writeHead(500, { 'Content-Type': 'application/json' });
    outgoing.end(JSON.stringify({ error: 'Local API error' }));
  }
});

server.on('upgrade', async (incoming, socket, head) => {
  const requestUrl = resolveLocalRequestUrl(incoming.url);
  if (!requestUrl) {
    rejectUpgrade(socket, 400);
    return;
  }
  const wsProto = String(incoming.headers['sec-websocket-protocol'] || '').trim();
  if (wsProto === 'vite-hmr' && requestUrl.pathname === '/') {
    return;
  }
  const origin = incoming.headers.origin;
  if (!origin || !allowedOrigins.has(origin)) {
    rejectUpgrade(socket);
    return;
  }
  const url = requestUrl;
  const match = url.pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/ws$/);
  if (!match) {
    rejectUpgrade(socket, 400);
    return;
  }
  let sessionId;
  try {
    sessionId = decodeURIComponent(match[1]);
  } catch {
    rejectUpgrade(socket, 400);
    return;
  }
  try {
    const response = await app.fetch(
      new Request(`${apiOrigin}/api/v1/sessions/${encodeURIComponent(sessionId)}`),
      env,
    );
    if (!response.ok) {
      rejectUpgrade(socket, 400);
      return;
    }
    sockets.handleUpgrade(incoming, socket, head, (client) => {
      app
        .getCoordinator(sessionId)
        .handleConnection(client, origin, url.searchParams.get('token'), env);
    });
  } catch {
    rejectUpgrade(socket, 400);
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Agora local server (Vite HMR enabled): ${apiOrigin}`);
  console.log(`Agora Admin & 2D Studio: ${apiOrigin}/admin`);
});

async function stop() {
  for (const client of sockets.clients) client.terminate();
  sockets.close();
  server.close();
  env.close();
  await vite.close();
}
process.once('SIGINT', () => void stop());
process.once('SIGTERM', () => void stop());
