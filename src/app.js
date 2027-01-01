import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { clientOf } from './auth.js';
import { log as defaultLog } from './log.js';
import { countViewers } from './viewers.js';

const PUBLIC_DIR = path.join(import.meta.dirname, '../public');
// A tablet never reloads by itself, so the page compares this and reloads after an update.
const VERSION = String(Date.now());
const MAX_BODY_BYTES = 64 * 1024;
// A broken page must not flood the log.
const MAX_REPORTS_PER_HOUR = 30;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};
const PAGES = new Map([
  ['/', path.join(PUBLIC_DIR, 'index.html')],
  ...['icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest', 'frame.js', 'settings.js', 'menu.js', 'order.js', 'slideshow.js', 'style.css']
    .map((name) => [`/${name}`, path.join(PUBLIC_DIR, name)]),
]);

// `demo` and `family` are { library, cacheDir }, plus an optional describe() for the settings page. Visitors only ever get the demo.
export function createApp({ demo, family = null, login = null, viewers = countViewers(), log = defaultLog }) {
  let reports = [];

  // Problems on a tablet are otherwise invisible: nobody sees its console.
  function logReport(body, items) {
    const report = parseJson(body);
    if (!['script', 'photo', 'video'].includes(report?.kind) || typeof report.reason !== 'string') return false;
    reports = reports.filter((time) => Date.now() - time < 3600_000);
    if (reports.length >= MAX_REPORTS_PER_HOUR) return true;
    reports.push(Date.now());
    const item = items.find(({ file }) => `/media/${file}` === report.url);
    log.warn('page_problem', { kind: report.kind, ...(item && { name: item.name }), reason: report.reason.slice(0, 200) });
    return true;
  }

  async function logIn(req, res) {
    const body = await readBody(req);
    if (body === null) return send(res, 413, 'Too large');
    const { cookie, status } = login.attempt(req, new URLSearchParams(body).get('password') ?? '');
    if (!cookie) {
      log.warn('login_rejected', { status });
      return sendLoginPage(res, status, status === 429 ? 'Too many attempts. Try again in 15 minutes.' : 'Wrong password.');
    }
    log.info('login');
    res.writeHead(303, { location: '/', 'set-cookie': cookie, 'cache-control': 'no-store' });
    return res.end();
  }

  async function handle(req, res) {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (req.method === 'POST' && pathname === '/login' && login) return logIn(req, res);
    // A tunnel or proxy makes this public even when the server listens on localhost only.
    if (family && !login && req.headers['x-forwarded-for']) return send(res, 403, 'Set FAMILY_PASSWORD first');
    if (req.method === 'GET' && pathname === '/login' && login) return sendLoginPage(res, 200);

    // The only place that decides who sees what. Everything below uses this one view.
    const isFamily = family !== null && (!login || login.hasSession(req));
    const { library, cacheDir, describe = () => null } = isFamily ? family : demo;

    if (req.method === 'POST' && pathname === '/api/sync') {
      if (!isFamily) return send(res, 401, 'Log in first');
      // Not awaited: converting videos can take minutes. The page follows the status in /api/media.
      library.sync().catch(() => { /* logged by the library and shown as the status */ });
      return send(res, 202, 'Syncing');
    }
    if (req.method === 'POST' && pathname === '/api/focus') {
      if (!isFamily) return send(res, 401, 'Log in first');
      const folders = parseFolders(await readBody(req));
      if (!folders) return send(res, 400, 'Expected a list of folder names');
      library.focus(folders).catch(() => { /* as above */ });
      return send(res, 202, 'Fetching');
    }
    if (req.method === 'POST' && pathname === '/api/turn') {
      if (!isFamily) return send(res, 401, 'Log in first');
      const id = parseJson(await readBody(req));
      const done = typeof id === 'string' && await library.turn(id);
      return send(res, done ? 200 : 404, done ? 'Turned' : 'No such photo');
    }
    if (req.method === 'POST' && pathname === '/api/problem') {
      if (!isFamily) return send(res, 401, 'Log in first');
      const understood = logReport(await readBody(req), library.items());
      return send(res, understood ? 202 : 400, understood ? 'Noted' : 'Expected a kind and a reason');
    }
    if (req.method !== 'GET') return send(res, 405, 'Method not allowed');

    if (pathname === '/api/media') {
      // Two equal tablets in one home count as one.
      viewers.seen(isFamily ? 'family' : 'demo', `${clientOf(req)} ${req.headers['user-agent']}`);
      const items = library.items().map(({ key, kind, folders, taken, look, width, height, file, backdrop }) => ({
        id: key, kind, folders, taken, look, width, height, url: `/media/${file}`, backdrop: `/media/${backdrop}`,
      }));
      return sendJson(res, {
        // Differs between both views, so logging in or out also reloads the page.
        version: `${VERSION}-${isFamily ? 'family' : 'demo'}`,
        demo: !isFamily,
        canLogIn: login !== null,
        source: describe(),
        sync: library.syncStatus(),
        totals: library.totals(),
        items,
      });
    }

    const media = /^\/media\/([0-9a-f]{32}(?:-r[123])?(?:\.jpg|\.mp4|-bg\.jpg))$/.exec(pathname);
    if (media) {
      return sendFile(req, res, path.join(cacheDir, media[1]), 'private, max-age=31536000, immutable');
    }
    if (PAGES.has(pathname)) return sendFile(req, res, PAGES.get(pathname), 'private, no-cache');
    return send(res, 404, 'Not found');
  }

  return createServer((req, res) => {
    handle(req, res).catch((error) => {
      log.error('request_failed', { path: req.url.split('?')[0], reason: error.stack });
      if (!res.headersSent) send(res, 500, 'Internal error');
      else res.destroy();
    });
  });
}

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(body);
}

async function sendLoginPage(res, status, message) {
  const page = await readFile(path.join(PUBLIC_DIR, 'login.html'), 'utf8');
  send(res, status, page.replace('<!--message-->', message ? `<p role="alert">${message}</p>` : ''), TYPES['.html']);
}

// Returns null when the body is too large.
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
    // Reading on for a little lets the client receive the 413 instead of a broken connection.
    else if (size > 16 * MAX_BODY_BYTES) break;
  }
  return size > MAX_BODY_BYTES ? null : Buffer.concat(chunks).toString();
}

function parseJson(body) {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function parseFolders(body) {
  const folders = parseJson(body);
  return Array.isArray(folders) && folders.every((name) => typeof name === 'string') ? folders : null;
}

const sendJson = (res, value) => send(res, 200, JSON.stringify(value), 'application/json; charset=utf-8');

async function sendFile(req, res, file, cacheControl) {
  let size;
  try {
    ({ size } = await stat(file));
  } catch (error) {
    if (error.code === 'ENOENT') return send(res, 404, 'Not found');
    throw error;
  }
  const headers = {
    'content-type': TYPES[path.extname(file)],
    'cache-control': cacheControl,
    'accept-ranges': 'bytes',
    'x-content-type-options': 'nosniff',
  };
  // Some mobile browsers refuse to play video without range support.
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
  const start = range ? Number(range[1]) : 0;
  const end = Math.min(range?.[2] ? Number(range[2]) : size - 1, size - 1);
  if (range && start > end) {
    res.writeHead(416, { 'content-range': `bytes */${size}` });
    return res.end();
  }
  if (range) headers['content-range'] = `bytes ${start}-${end}/${size}`;
  res.writeHead(range ? 206 : 200, { ...headers, 'content-length': size === 0 ? 0 : end - start + 1 });
  if (size === 0) return res.end();
  pipeline(createReadStream(file, { start, end }), res, () => {});
}
