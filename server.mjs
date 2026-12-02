import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(root, 'dist');
const port = Number(process.env.PORT || 8080);

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function trimEnvironmentValue(value) {
  return String(value || '').trim().replace(/^['"]|['"]$/g, '').replace(/\/+$/, '');
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

async function proxyZetuPayWebhook(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    sendJson(response, 405, { error: 'Method not allowed' });
    return;
  }

  const chunks = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  const rawBody = Buffer.concat(chunks);

  const supabaseUrl = trimEnvironmentValue(process.env.VITE_SUPABASE_URL);
  if (!supabaseUrl) {
    sendJson(response, 500, { error: 'VITE_SUPABASE_URL is not configured' });
    return;
  }

  const publishableKey = trimEnvironmentValue(process.env.VITE_SUPABASE_PUBLISHABLE_KEY);
  if (!publishableKey) {
    sendJson(response, 500, { error: 'VITE_SUPABASE_PUBLISHABLE_KEY is not configured' });
    return;
  }

  const functionUrl = `${supabaseUrl}/functions/v1/zetupay-callback`;
  const headers = {
    'Content-Type': request.headers['content-type'] || 'application/json',
    'apikey': publishableKey,
    'Authorization': `Bearer ${publishableKey}`,
  };
  if (request.headers['x-zetupay-signature']) {
    headers['x-zetupay-signature'] = request.headers['x-zetupay-signature'];
  }

  try {
    const upstream = await fetch(functionUrl, {
      method: 'POST',
      headers,
      body: rawBody,
    });
    const text = await upstream.text();
    response.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') || 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    response.end(text);
  } catch (error) {
    console.error('ZetuPay callback proxy failed', error);
    sendJson(response, 502, { error: 'Callback function unavailable' });
  }
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);

  if (url.pathname === '/webhooks/zetupay' || url.pathname === '/api/zetupay/callback') {
    await proxyZetuPayWebhook(request, response);
    return;
  }

  if (url.pathname === '/health') {
    sendJson(response, 200, { status: 'ok' });
    return;
  }

  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';

  const requestedFile = path.resolve(distDir, `.${pathname}`);
  if (!requestedFile.startsWith(distDir + path.sep)) {
    sendJson(response, 403, { error: 'Forbidden' });
    return;
  }

  const fileExists = fs.existsSync(requestedFile) && fs.statSync(requestedFile).isFile();
  const filePath = fileExists ? requestedFile : path.join(distDir, 'index.html');

  fs.readFile(filePath, (error, data) => {
    if (error) {
      sendJson(response, 404, { error: 'Not found' });
      return;
    }

    const extension = path.extname(filePath).toLowerCase();
    response.writeHead(200, {
      'Content-Type': mimeTypes[extension] || 'application/octet-stream',
      'Cache-Control': filePath.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600',
    });
    response.end(data);
  });
});

server.listen(port, '0.0.0.0', () => {
  console.log(`Server listening on port ${port}`);
});
