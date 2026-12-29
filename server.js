import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { POST as generate } from './api/generate.js';
import { POST as regenerate } from './api/regenerate.js';

const PORT = process.env.PORT || 3000;
const ROOT = fileURLToPath(new URL('./public', import.meta.url));
const API = { '/api/generate': generate, '/api/regenerate': regenerate };
const KEEP_BYTES = 200 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    // Зайве дочитуємо, але не зберігаємо: обробник сам відхилить завелике тіло.
    if (size <= KEEP_BYTES) chunks.push(chunk);
    size += chunk.length;
  }
  return Buffer.concat(chunks);
}

async function handleApi(req, res, handler) {
  if (req.method !== 'POST') {
    res.writeHead(405, { Allow: 'POST' }).end();
    return;
  }
  const response = await handler(new Request(`http://localhost${req.url}`, {
    method: 'POST',
    headers: { 'x-forwarded-for': req.socket.remoteAddress ?? '' },
    body: await readBody(req),
  }));
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(await response.text());
}

async function handleStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  try {
    const path = decodeURIComponent(pathname);
    const file = resolve(ROOT, `.${path.endsWith('/') ? `${path}index.html` : path}`);
    const type = TYPES[extname(file)];
    if (!file.startsWith(ROOT + sep) || !type) throw new Error('not found');
    const content = await readFile(file);
    res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Не знайдено');
  }
}

createServer(async (req, res) => {
  try {
    const pathname = req.url.split('?')[0];
    if (Object.hasOwn(API, pathname)) await handleApi(req, res, API[pathname]);
    else await handleStatic(req, res, pathname);
  } catch {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}).listen(PORT, () => console.log(`http://localhost:${PORT}`));
