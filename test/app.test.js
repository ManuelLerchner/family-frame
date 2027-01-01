import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { familyLogin, phoneLogin } from '../src/auth.js';
import { openTracks } from '../src/tracks.js';

const PASSWORD = 'test-family-password';
const phones = [
  { user: 'anna', name: 'Anna', password: 'test-phone-password-a' },
  { user: 'ben', name: 'Ben', password: 'test-phone-password-b' },
];
const MEDIA = { demo: 'd'.repeat(32), family: 'f'.repeat(32) };
const seconds = () => Math.floor(Date.now() / 1000);
const basic = (user, password) => ({ authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` });
const at = (tst, extra) => ({ _type: 'location', lat: 52.5, lon: 13.4, tst, ...extra });

async function setup(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'family-frame-'));
  const file = path.join(directory, 'tracks.json');
  const tracks = await openTracks({ file, phones });
  const libraryWith = (name) => {
    const library = {
      syncs: 0,
      items: () => [{ kind: 'photo', folders: [name], file: `${name}.jpg`, backdrop: `${name}-bg.jpg` }],
      iconOf: () => null,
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
    views[name] = { library: libraryWith(name), locations: name === 'family' ? tracks : { current: async () => [{ name: 'Demo', track: [] }] }, cacheDir };
    if (name === 'family') views[name].describe = () => 'family folder';
  }
  const logged = [];
  const write = (event, fields) => logged.push({ event, ...fields });
  const log = { info: write, warn: write, error: write };
  const app = createApp({
    ...views, login: familyLogin({ password: PASSWORD }), phoneLogin: phoneLogin({ phones }), tracks, log,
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
  const report = (message, headers = basic('anna', phones[0].password)) => fetch(`${url}/owntracks`, {
    method: 'POST', headers, body: typeof message === 'string' ? message : JSON.stringify(message),
  });
  const sync = (headers) => fetch(`${url}/api/sync`, { method: 'POST', headers });
  return { file, library: views.family.library, logged, tracks, get, logIn, report, sync };
}

test('visitors only get the demo, the family only its own data', async (t) => {
  const { get, logIn, report } = await setup(t);
  await report(at(seconds()));
  const seen = async (headers) => {
    const media = await (await get('/api/media', headers)).json();
    const people = await (await get('/api/locations', headers)).json();
    const status = async (name) => (await get(`/media/${MEDIA[name]}.jpg`, headers)).status;
    return [media.demo, media.items[0].folders[0], people[0].name, await status('demo'), await status('family')];
  };
  const visitor = [true, 'demo', 'Demo', 200, 404];
  assert.deepEqual(await seen({}), visitor);
  assert.deepEqual(await seen(basic('anna', phones[0].password)), visitor);
  const cookie = (await logIn(PASSWORD)).headers.get('set-cookie').split(';')[0];
  assert.deepEqual(await seen({ cookie }), [false, 'family', 'Anna', 404, 200]);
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

test('a phone can report its position', async (t) => {
  const { report, tracks } = await setup(t);
  const response = await report(at(seconds()));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
  const people = await tracks.current();
  assert.deepEqual(people.map(({ name, track }) => [name, track.length]), [['Anna', 1], ['Ben', 0]]);
});

test('wrong phone credentials are refused', async (t) => {
  const { report, tracks } = await setup(t);
  for (const headers of [{}, basic('anna', phones[1].password), basic('nobody', 'x'), { authorization: 'Basic !!' }]) {
    assert.equal((await report(at(seconds()), headers)).status, 401);
  }
  assert.equal((await tracks.current())[0].track.length, 0);
});

test('other, unusable and oversized messages never become positions', async (t) => {
  const { report, tracks } = await setup(t);
  const now = seconds();
  const ignored = ['', { _type: 'transition', lat: 1, lon: 1, tst: now }, at(now, { lat: 91 }), at(now, { lon: '13' }),
    at(now, { acc: 5000 }), at(now + 3600), at(now - 90_000), null, [at(now)]];
  for (const message of ignored) assert.equal((await report(message)).status, 200);
  assert.equal((await report('{')).status, 400);
  assert.equal((await report('x'.repeat(100_000))).status, 413);
  assert.equal((await tracks.current())[0].track.length, 0);
});

test('late positions are sorted in, and survive a restart until 24 hours have passed', async (t) => {
  const { file, report, tracks } = await setup(t);
  const now = seconds();
  for (const offset of [0, -600, -300, -300]) await report(at(now + offset));
  await tracks.save();
  const times = async (source) => (await source.current())[0].track.map(([, , time]) => time - now);
  assert.deepEqual(await times(await openTracks({ file, phones })), [-600, -300, 0]);

  const later = await openTracks({ file, phones, now: () => (now + 86_400 - 400) * 1000 });
  assert.deepEqual(await times(later), [-300, 0]);
  await later.save();
  assert.equal(JSON.parse(await readFile(file, 'utf8')).anna.length, 2);
});

test('removing a phone deletes its saved path', async (t) => {
  const { file, report, tracks } = await setup(t);
  await report(at(seconds()));
  await tracks.save();
  await (await openTracks({ file, phones: [phones[1]] })).save();
  assert.deepEqual(Object.keys(JSON.parse(await readFile(file, 'utf8'))), ['ben']);
});

test('without a password, forwarded requests are refused', async (t) => {
  const app = createApp({ demo: {}, family: { library: { items: () => [], syncStatus: () => ({}) } } });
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
  assert.equal((await sync(basic('anna', phones[0].password))).status, 401);
  assert.equal(library.syncs, 0);
  const cookie = (await logIn(PASSWORD)).headers.get('set-cookie').split(';')[0];
  assert.equal((await sync({ cookie })).status, 202);
  assert.equal(library.syncs, 1);
});

test('guessing a phone password is limited, without blocking that phone elsewhere or other phones', async (t) => {
  const { report } = await setup(t);
  const from = (address, user, password) => ({ ...basic(user, password), 'x-forwarded-for': address });
  for (let i = 0; i < 5; i += 1) await report(at(seconds()), from('1.1.1.1', 'anna', `guess-${i}`));
  const status = async (...args) => (await report(at(seconds()), from(...args))).status;
  assert.equal(await status('1.1.1.1', 'anna', phones[0].password), 429);
  assert.equal(await status('2.2.2.2', 'anna', phones[0].password), 200);
  assert.equal(await status('1.1.1.1', 'ben', phones[1].password), 200);
});

test('logs phone activity without coordinates or passwords', async (t) => {
  const { logged, report } = await setup(t);
  await report(at(seconds(), { batt: 42, acc: 12 }));
  await report(at(seconds(), { lat: 91 }));
  await report(at(seconds()), basic('ben', 'wrong-password'));
  await report(at(seconds()), basic('stranger', 'wrong-password'));
  assert.deepEqual(logged, [
    { event: 'position_stored', phone: 'anna', battery: 42, accuracy: 12 },
    { event: 'position_ignored', phone: 'anna' },
    { event: 'phone_rejected', status: 401, phone: 'ben' },
    { event: 'phone_rejected', status: 401 },
  ]);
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
  assert.ok(files.length > 10);
  for (const file of files) {
    const response = await get(file);
    assert.equal(response.status, 200, file);
    assert.notEqual(response.headers.get('content-type'), 'undefined', file);
  }
});
