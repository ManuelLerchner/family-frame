import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openLibrary } from '../src/library.js';

const prepare = async ({ output }) => {
  await writeFile(`${output}.jpg`, '');
  await writeFile(`${output}-bg.jpg`, '');
  return { width: 4, height: 3 };
};
const item = (id, version = '1') => ({ id, version, name: id, kind: 'photo', folders: [], taken: null });
const quiet = { info() {}, warn() {}, error() {} };

async function setup(t) {
  const cacheDir = await mkdtemp(path.join(tmpdir(), 'family-frame-'));
  t.after(() => rm(cacheDir, { recursive: true }));
  const source = { items: [], downloads: [], list: async () => source.items,
    download: async (id, file) => { source.downloads.push(id); await writeFile(file, id); } };
  const open = (options = {}) => openLibrary({ source, cacheDir, prepare, log: quiet, ...options });
  return { cacheDir, source, open };
}

test('downloads only new or changed photos and removes deleted ones', async (t) => {
  const { cacheDir, source, open } = await setup(t);
  const library = await open();
  source.items = [item('a'), item('b')];
  await library.sync();
  source.items = [item('a', '2')];
  await library.sync();
  await library.sync();
  assert.deepEqual(source.downloads, ['a', 'b', 'a']);
  assert.equal(library.items().length, 1);
  assert.equal((await readdir(cacheDir)).filter((name) => name.endsWith('.jpg')).length, 2);
});

test('keeps showing cached photos after a restart when listing fails', async (t) => {
  const { source, open } = await setup(t);
  source.items = [item('a')];
  await (await open()).sync();
  source.list = async () => { throw new Error('offline'); };
  const restarted = await open();
  await assert.rejects(restarted.sync(), /offline/);
  assert.equal(restarted.items().length, 1);
});

test('an unreadable file does not block the others and is not downloaded again', async (t) => {
  const { source, open } = await setup(t);
  source.items = [item('bad'), item('good')];
  const library = await open({ prepare: async (options) => {
    if (await readFile(options.input, 'utf8') === 'bad') throw new Error('corrupt');
    return prepare(options);
  } });
  assert.deepEqual(await library.sync(), { total: 1, added: 1, failed: 1 });
  assert.deepEqual(library.syncStatus().skipped, [{ name: 'bad', reason: 'corrupt' }]);
  await library.sync();
  assert.deepEqual(source.downloads, ['bad', 'good']);
});

test('moving a file to another folder does not download it again', async (t) => {
  const { source, open } = await setup(t);
  const library = await open();
  source.items = [item('a')];
  await library.sync();
  source.items = [{ ...item('a'), folders: ['Holiday'] }];
  await library.sync();
  assert.deepEqual(source.downloads, ['a']);
  assert.deepEqual(library.items()[0].folders, ['Holiday']);
});

test('an interrupted import continues where it stopped', async (t) => {
  const { source, open } = await setup(t);
  source.items = [item('a'), item('b')];
  const { download } = source;
  let stopped;
  const reachedSecond = new Promise((resolve) => {
    source.download = (id, file) => {
      if (id === 'a') return download(id, file);
      resolve();
      return new Promise((_, reject) => { stopped = reject; });
    };
  });
  const interrupted = (await open()).sync();
  await reachedSecond;
  source.download = download;
  const restarted = await open();
  assert.equal(restarted.items().length, 1);
  await restarted.sync();
  assert.deepEqual(source.downloads, ['a', 'b']);
  stopped(new Error('stopped'));
  await interrupted;
});

test('reports when the last successful sync was, even after a failed one', async (t) => {
  const { source, open } = await setup(t);
  let time = 0;
  const library = await open({ now: () => time });
  assert.deepEqual(library.syncStatus(), { running: false, failed: false, skipped: [], secondsAgo: null });
  const first = library.sync();
  assert.equal(library.syncStatus().running, true);
  await first;
  time = 60_000;
  source.list = async () => { throw new Error('offline'); };
  await assert.rejects(library.sync());
  assert.deepEqual(library.syncStatus(), { running: false, failed: true, skipped: [], secondsAgo: 60 });
});
