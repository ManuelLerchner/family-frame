import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { familyLogin } from '../src/auth.js';
import { countViewers } from '../src/viewers.js';

const PASSWORD = 'test-family-password';
const MEDIA = { demo: 'd'.repeat(32), family: 'f'.repeat(32) };

async function setup(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'family-frame-'));
  const libraryWith = (name) => {
    const library = {
      syncs: 0,
      focused: null,
      items: () => [{ kind: 'photo', name: 'Beach.jpg', folders: [name], file: `${name}.jpg`, backdrop: `${name}-bg.jpg` }],
      totals: () => [{ folders: [name], photo: 1, video: 0 }],
      focus: async (folders) => { library.focused = folders; },
      turn: async (id) => id === MEDIA[name],
      syncStatus: () => ({}),
      sync: async () => { library.syncs += 1; },
    };
    return library;
  };
  const views = {};
  for (const name of ['demo', 'family']) {
    const cacheDir = path.join(directory, name);
    await mkdir(cacheDir);
    await writeFile(path.join(cacheDir, `${MEDIA[name]}.jpg`), name);
    views[name] = { library: libraryWith(name), cacheDir };
    if (name === 'family') views[name].describe = () => 'family folder';
  }
  const logged = [];
  const write = (event, fields) => logged.push({ event, ...fields });
  const log = { info: write, warn: write, error: write };
  const viewers = countViewers();
  const app = createApp({
    viewers,
    ...views, login: familyLogin({ password: PASSWORD }), log,
  });
  await new Promise((resolve) => { app.listen(0, '127.0.0.1', resolve); });
  t.after(async () => {
    app.closeAllConnections();
    app.close();
    await rm(directory, { recursive: true });
  });
  const url = `http://127.0.0.1:${app.address().port}`;
  const get = (pathname, headers) => fetch(url + pathname, { headers });
  const logIn = (password, headers) => fetch(`${url}/login`, {
    method: 'POST', body: new URLSearchParams({ password }), redirect: 'manual', headers,
  });
  const sync = (headers) => fetch(`${url}/api/sync`, { method: 'POST', headers });
  const focus = (body, headers) => fetch(`${url}/api/focus`, { method: 'POST', headers, body });
  const report = (problem, headers) => fetch(`${url}/api/problem`, { method: 'POST', headers, body: JSON.stringify(problem) });
  const turn = (id, headers) => fetch(`${url}/api/turn`, { method: 'POST', headers, body: JSON.stringify(id) });
  return { directory, turn, report, library: views.family.library, logged, viewers, get, logIn, sync, focus };
}

test('visitors only get the demo, the family only its own data', async (t) => {
  const { get, logIn } = await setup(t);
  const seen = async (headers) => {
    const media = await (await get('/api/media', headers)).json();
    const status = async (name) => (await get(`/media/${MEDIA[name]}.jpg`, headers)).status;
    return [media.demo, media.items[0].folders[0], await status('demo'), await status('family')];
  };
  const visitor = [true, 'demo', 200, 404];
  assert.deepEqual(await seen({}), visitor);
  const cookie = (await logIn(PASSWORD)).headers.get('set-cookie').split(';')[0];
  assert.deepEqual(await seen({ cookie }), [false, 'family', 404, 200]);
  assert.deepEqual(await seen({ cookie: `${cookie}0` }), visitor);
  assert.match(await (await get('/login')).text(), /Family password/);
});

test('the family password opens a session, and a changed cookie does not', async (t) => {
  const { get, logIn } = await setup(t);
  assert.equal((await logIn('wrong')).status, 401);
  const response = await logIn(PASSWORD, { 'x-forwarded-proto': 'https' });
  assert.equal(response.status, 303);
  const header = response.headers.get('set-cookie');
  assert.match(header, /HttpOnly; SameSite=Lax; Secure$/);
  const cookie = header.split(';')[0];
  const isDemo = async (value) => (await (await get('/api/media', { cookie: value })).json()).demo;
  assert.equal(await isDemo(cookie), false);
  const [name, expires, signature] = cookie.split(/[=.]/);
  assert.equal(await isDemo(`${name}=${Number(expires) + 1}.${signature}`), true);
});

test('sessions end after a year and when the password changes', () => {
  let time = Date.now();
  const now = () => time;
  const login = familyLogin({ password: PASSWORD, now });
  const req = { headers: {}, socket: { remoteAddress: 'x' } };
  const session = { headers: { cookie: login.attempt(req, PASSWORD).cookie.split(';')[0] } };
  assert.equal(login.hasSession(session), true);
  assert.equal(familyLogin({ password: 'another-family-password', now }).hasSession(session), false);
  time += 366 * 24 * 3600_000;
  assert.equal(login.hasSession(session), false);
});

test('repeated wrong passwords block that client only, even if it fakes its address', async (t) => {
  const { logIn } = await setup(t);
  for (let i = 0; i < 5; i += 1) await logIn('wrong', { 'x-forwarded-for': `9.9.9.${i}, 1.1.1.1` });
  assert.equal((await logIn(PASSWORD, { 'x-forwarded-for': '8.8.8.8, 1.1.1.1' })).status, 429);
  assert.equal((await logIn(PASSWORD, { 'x-forwarded-for': '2.2.2.2' })).status, 303);
});

test('without a password, forwarded requests are refused', async (t) => {
  const app = createApp({ demo: {}, family: { library: { items: () => [], totals: () => null, syncStatus: () => ({}) } } });
  await new Promise((resolve) => { app.listen(0, '127.0.0.1', resolve); });
  t.after(() => {
    app.closeAllConnections();
    app.close();
  });
  const url = `http://127.0.0.1:${app.address().port}/api/media`;
  assert.equal((await fetch(url)).status, 200);
  assert.equal((await fetch(url, { headers: { 'x-forwarded-for': '1.1.1.1' } })).status, 403);
});

test('only a logged-in device can start a sync', async (t) => {
  const { library, logIn, sync } = await setup(t);
  assert.equal((await sync()).status, 401);
  assert.equal(library.syncs, 0);
  const cookie = (await logIn(PASSWORD)).headers.get('set-cookie').split(';')[0];
  assert.equal((await sync({ cookie })).status, 202);
  assert.equal(library.syncs, 1);
});

test('only a logged-in device can ask for more of a folder', async (t) => {
  const { library, logIn, focus } = await setup(t);
  assert.equal((await focus('["Holiday"]')).status, 401);
  const cookie = (await logIn(PASSWORD)).headers.get('set-cookie').split(';')[0];
  for (const body of ['', '{', '"Holiday"', '[1]']) assert.equal((await focus(body, { cookie })).status, 400);
  assert.equal(library.focused, null);
  assert.equal((await focus('["Holiday"]', { cookie })).status, 202);
  assert.deepEqual(library.focused, ['Holiday']);
});

test('only a logged-in device can turn a photo, and turned photos are served', async (t) => {
  const { directory, get, logIn, turn } = await setup(t);
  assert.equal((await turn(MEDIA.family)).status, 401);
  const cookie = (await logIn(PASSWORD)).headers.get('set-cookie').split(';')[0];
  for (const wrong of [MEDIA.demo, 1, null]) assert.equal((await turn(wrong, { cookie })).status, 404);
  assert.equal((await turn(MEDIA.family, { cookie })).status, 200);
  await writeFile(path.join(directory, 'family', `${MEDIA.family}-r1.jpg`), 'turned');
  assert.equal(await (await get(`/media/${MEDIA.family}-r1.jpg`, { cookie })).text(), 'turned');
  assert.equal((await get(`/media/${MEDIA.family}-r1.jpg`)).status, 404);
});

test('counts visitors and family devices separately', async (t) => {
  const { viewers, get, logIn } = await setup(t);
  await get('/');
  assert.deepEqual(viewers.counts(), { family: 0, demo: 0 });
  await get('/api/media');
  const cookie = (await logIn(PASSWORD)).headers.get('set-cookie').split(';')[0];
  await get('/api/media', { cookie, 'x-forwarded-for': '1.1.1.1' });
  await get('/api/media', { cookie, 'x-forwarded-for': '1.1.1.1' });
  assert.deepEqual(viewers.counts(), { family: 1, demo: 1 });
});

test('logs problems of family devices only, and not endlessly', async (t) => {
  const { logged, logIn, report } = await setup(t);
  const problem = { kind: 'photo', url: '/media/family.jpg', reason: 'x'.repeat(500) };
  assert.equal((await report(problem)).status, 401);
  const cookie = (await logIn(PASSWORD)).headers.get('set-cookie').split(';')[0];
  logged.length = 0;
  for (const invalid of [null, {}, { kind: 'other', reason: 'x' }, { kind: 'photo', reason: 1 }]) {
    assert.equal((await report(invalid, { cookie })).status, 400);
  }
  for (let i = 0; i < 40; i += 1) assert.equal((await report(problem, { cookie })).status, 202);
  assert.equal(logged.length, 30);
  assert.deepEqual(logged[0], { event: 'page_problem', kind: 'photo', name: 'Beach.jpg', reason: 'x'.repeat(200) });
});

test('logs logins without the password', async (t) => {
  const { logged, logIn } = await setup(t);
  await logIn('wrong');
  await logIn(PASSWORD);
  assert.deepEqual(logged, [{ event: 'login_rejected', status: 401 }, { event: 'login' }]);
});

test('only the family sees where the photos come from', async (t) => {
  const { get, logIn } = await setup(t);
  assert.equal((await (await get('/api/media')).json()).source, null);
  const cookie = (await logIn(PASSWORD)).headers.get('set-cookie').split(';')[0];
  assert.equal((await (await get('/api/media', { cookie })).json()).source, 'family folder');
});

test('every file the page refers to is served with its type', async (t) => {
  const { get } = await setup(t);
  const files = [...(await (await get('/')).text()).matchAll(/(?:href|src)="(\/[^"]+)"/g)].map(([, file]) => file);
  assert.ok(files.length >= 8);
  for (const file of files) {
    const response = await get(file);
    assert.equal(response.status, 200, file);
    assert.notEqual(response.headers.get('content-type'), 'undefined', file);
  }
});
