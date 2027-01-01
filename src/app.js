import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { log as defaultLog } from './log.js';

const PUBLIC_DIR = path.join(import.meta.dirname, '../public');
const LEAFLET_DIR = path.join(import.meta.dirname, '../node_modules/leaflet/dist');
// A tablet never reloads by itself, so the page compares this and reloads after an update.
const VERSION = String(Date.now());
const MAX_BODY_BYTES = 64 * 1024;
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
  ...['icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest', 'ago.js', 'frame.js', 'settings.js', 'menu.js', 'slideshow.js', 'map.js', 'style.css']
    .map((name) => [`/${name}`, path.join(PUBLIC_DIR, name)]),
  ...['leaflet.js', 'leaflet.css'].map((name) => [`/${name}`, path.join(LEAFLET_DIR, name)]),
]);

// `demo` and `family` are { library, locations, cacheDir }, plus an optional describe() for the settings page. Visitors only ever get the demo.
// `phoneLogin` allows reporting positions to `tracks`, never reading.
export function createApp({ demo, family = null, login = null, phoneLogin = null, tracks = null, log = defaultLog }) {
  async function receivePosition(req, res) {
    const { phone, status, user } = phoneLogin.attempt(req);
    if (!phone) {
      log.warn('phone_rejected', { status, ...(user && { phone: user }) });
      res.setHeader('www-authenticate', 'Basic realm="OwnTracks"');
      return send(res, status, status === 429 ? 'Too many attempts' : 'Wrong username or password');
    }
    const body = await readBody(req);
    if (body === null) return send(res, 413, 'Too large');
    let message = null;
    try {
      // OwnTracks sends empty bodies for some events.
      if (body) message = JSON.parse(body);
    } catch {
      return send(res, 400, 'Invalid JSON');
    }
    if (message?._type === 'location') {
      const stored = tracks.record(phone.user, message);
      const { batt: battery, acc: accuracy } = message;
      log.info(stored ? 'position_stored' : 'position_ignored', {
        phone: phone.user,
        ...(Number.isFinite(battery) && { battery }),
        ...(Number.isFinite(accuracy) && { accuracy }),
      });
    }
    // Unusable positions count as received too; otherwise the phone would resend them forever.
    return sendJson(res, []);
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
    if (req.method === 'POST' && pathname === '/owntracks' && phoneLogin) return receivePosition(req, res);
    if (req.method === 'POST' && pathname === '/login' && login) return logIn(req, res);
    // A tunnel or proxy makes this public even when the server listens on localhost only.
    if (family && !login && req.headers['x-forwarded-for']) return send(res, 403, 'Set FAMILY_PASSWORD first');
    if (req.method === 'GET' && pathname === '/login' && login) return sendLoginPage(res, 200);

    // The only place that decides who sees what. Everything below uses this one view.
    const isFamily = family !== null && (!login || login.hasSession(req));
    const { library, locations, cacheDir, describe = () => null } = isFamily ? family : demo;

    if (req.method === 'POST' && pathname === '/api/sync') {
      if (!isFamily) return send(res, 401, 'Log in first');
      // Not awaited: converting videos can take minutes. The page follows the status in /api/media.
      library.sync().catch(() => { /* logged by the library and shown as the status */ });
      return send(res, 202, 'Syncing');
    }
    if (req.method !== 'GET') return send(res, 405, 'Method not allowed');

    if (pathname === '/api/media') {
      const items = library.items().map(({ kind, folders, taken, width, height, file, backdrop }) => ({
        kind, folders, taken, width, height, url: `/media/${file}`, backdrop: `/media/${backdrop}`,
      }));
      return sendJson(res, {
        // Differs between both views, so logging in or out also reloads the page.
        version: `${VERSION}-${isFamily ? 'family' : 'demo'}`,
        demo: !isFamily,
        canLogIn: login !== null,
        source: describe(),
        sync: library.syncStatus(),
        items,
      });
    }
    if (pathname === '/api/locations') {
      const people = await locations.current();
      return sendJson(res, people.map((person) => {
        const icon = library.iconOf(person.name);
        return { ...person, icon: icon && `/media/${icon.file}` };
      }));
    }

    const media = /^\/media\/([0-9a-f]{32}(?:\.jpg|\.mp4|-bg\.jpg))$/.exec(pathname);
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
