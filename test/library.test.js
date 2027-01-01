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
  assert.deepEqual(source.downloads.slice(0, 2).sort(), ['a', 'b']);
  assert.deepEqual(source.downloads.slice(2), ['a']);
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
  const { bytes, ...result } = await library.sync();
  assert.deepEqual(result, { total: 2, cached: 1, added: 1, failed: 1, more: false });
  assert.ok(bytes > 0);
  assert.deepEqual(library.syncStatus().skipped, [{ name: 'bad', reason: 'corrupt' }]);
  await library.sync();
  assert.deepEqual([...source.downloads].sort(), ['bad', 'good']);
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
      if (!source.downloads.length) return download(id, file);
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
  assert.deepEqual([...source.downloads].sort(), ['a', 'b']);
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

const HOUR = 3600_000;
const many = (count, folder) => Array.from({ length: count }, (_, i) => ({ ...item(`${folder}${i}`), folders: [folder] }));
const inFolder = (library, folder) => library.items().filter(({ folders }) => folders[0] === folder).length;

test('keeps only part of a large source, with something from every folder', async (t) => {
  const { cacheDir, source, open } = await setup(t);
  source.items = [...many(200, 'Large'), ...many(3, 'Small')];
  const library = await open({ size: 20 });
  const { total, cached } = await library.sync();
  assert.deepEqual([total, cached, source.downloads.length], [203, 20, 20]);
  assert.equal(inFolder(library, 'Small'), 3);
  assert.deepEqual(library.totals().map(({ photo }) => photo), [200, 3]);
  assert.equal((await readdir(cacheDir)).filter((name) => name.endsWith('-bg.jpg')).length, 20);
  await library.sync();
  assert.equal(source.downloads.length, 20);
});

test('swaps a few every hour, and every picture gets its turn before any repeats', async (t) => {
  const { source, open } = await setup(t);
  let time = HOUR;
  source.items = many(40, 'Large');
  const library = await open({ size: 10, swapsPerHour: 5, now: () => time });
  await library.sync();
  for (let hour = 1; hour <= 6; hour += 1) {
    time += HOUR;
    await library.sync();
    assert.equal(source.downloads.length, 10 + 5 * hour);
    assert.equal(library.items().length, 10);
  }
  assert.equal(new Set(source.downloads).size, 40);
  time += HOUR;
  await library.sync();
  assert.equal(source.downloads.length, 45);
});

test('new uploads come first, also after a restart', async (t) => {
  const { source, open } = await setup(t);
  source.items = many(40, 'Large');
  await (await open({ size: 10 })).sync();
  const library = await open({ size: 10 });
  source.items = [...source.items, item('upload')];
  await library.sync();
  assert.equal(source.downloads.length, 11);
  assert.ok(library.items().some(({ id }) => id === 'upload'));
  assert.equal(library.items().length, 10);
});

test('fetches more of the folder someone opened, until it is closed or forgotten', async (t) => {
  const { source, open } = await setup(t);
  let time = HOUR;
  source.items = [...many(50, 'Large'), ...many(50, 'Other')];
  const library = await open({ size: 30, now: () => time });
  await library.sync();
  assert.equal(inFolder(library, 'Large'), 15);
  await library.focus(['Large']);
  assert.deepEqual([inFolder(library, 'Large'), inFolder(library, 'Other')], [20, 10]);
  const fetched = source.downloads.length;
  await library.focus([]);
  await library.sync();
  assert.equal(source.downloads.length, fetched);
  await library.focus(['Other']);
  time += 20 * 60_000;
  const before = source.downloads.length;
  await library.sync();
  assert.equal(source.downloads.length, before);
});

test('a changed picture stays visible until its new version is ready', async (t) => {
  const { source, open } = await setup(t);
  source.items = [item('a')];
  const library = await open();
  await library.sync();
  source.items = [item('a', '2')];
  const { download } = source;
  source.download = async () => { throw new Error('offline'); };
  await library.sync();
  assert.equal(library.items().length, 1);
  source.download = download;
  await library.sync();
  assert.equal(library.items().length, 1);
  assert.equal(source.downloads.length, 2);
});

test('lowering the limit shrinks the cache', async (t) => {
  const { source, open } = await setup(t);
  source.items = many(20, 'Large');
  await (await open({ size: 20 })).sync();
  const library = await open({ size: 5 });
  await library.sync();
  assert.equal(library.items().length, 5);
  assert.equal(source.downloads.length, 20);
});

test('describes the look of old and new files once, and a failure costs nothing', async (t) => {
  const { source, open } = await setup(t);
  source.items = [item('a')];
  await (await open({ look: async () => undefined })).sync();
  const described = [];
  const look = async (file) => {
    described.push(file);
    if (described.length === 2) throw new Error('unreadable');
    return 'f00';
  };
  const library = await open({ look });
  source.items = [item('a'), item('b')];
  await library.sync();
  await library.sync();
  assert.deepEqual(library.items().map((entry) => entry.look), ['f00', null]);
  assert.equal(described.length, 2);
});

// Judges as told. `finished` resolves once every photo was judged.
function judgeOf(verdicts) {
  const judged = [];
  let finish;
  const finished = new Promise((resolve) => { finish = resolve; });
  return {
    judged,
    finished,
    async judge(file) {
      const content = await readFile(file, 'utf8');
      judged.push(content);
      return verdicts[content];
    },
    async rest() { if (judged.length >= Object.keys(verdicts).length) finish(); },
  };
}
// Files hold their history as text, such as "b+3".
const copy = async ({ input, output }) => {
  await writeFile(`${output}.jpg`, await readFile(input));
  await writeFile(`${output}-bg.jpg`, '');
  return { width: 4, height: 3 };
};
const turn = async ({ input, output, quarters }) => {
  await writeFile(`${output}.jpg`, `${await readFile(input, 'utf8')}+${quarters}`);
  await writeFile(`${output}-bg.jpg`, '');
  return { width: 3, height: 4 };
};

test('turns photos that lie on their side, judges each once and lets a person decide', async (t) => {
  const { cacheDir, source, open } = await setup(t);
  const uprightJudge = judgeOf({ a: 0, b: 3 });
  const library = await open({ prepare: copy, turn, uprightJudge });
  const find = (id) => library.items().find((each) => each.id === id);
  const contentOf = (id) => readFile(path.join(cacheDir, find(id).file), 'utf8');
  source.items = [item('a'), item('b')];
  await library.sync();
  await uprightJudge.finished;
  assert.equal(await contentOf('a'), 'a');
  assert.equal(await contentOf('b'), 'b+3');
  assert.match(find('b').file, /^[0-9a-f]{32}-r3\.jpg$/);
  assert.equal(find('b').width, 3);

  assert.equal(await library.turn(find('b').key), true);
  assert.equal(await contentOf('b'), 'b+3+1');
  assert.equal(await library.turn('unknown'), false);
  await library.sync();
  assert.equal((await readdir(cacheDir)).filter((name) => name.endsWith('.jpg')).length, 4);
  assert.equal(uprightJudge.judged.length, 2);
});

test('a photo turned by hand stays that way after it was fetched again', async (t) => {
  const { cacheDir, source, open } = await setup(t);
  source.items = [item('a')];
  const library = await open({ prepare: copy, turn });
  await library.sync();
  await library.turn(library.items()[0].key);
  await rm(path.join(cacheDir, 'manifest.json'));
  const restarted = await open({ prepare: copy, turn });
  await restarted.sync();
  assert.equal(await readFile(path.join(cacheDir, restarted.items()[0].file), 'utf8'), 'a+1');
});

test('a broken model is not asked about every photo', async (t) => {
  const { source, open } = await setup(t);
  source.items = [item('a'), item('b')];
  let asked = 0;
  let rested;
  const resting = new Promise((resolve) => { rested = resolve; });
  const library = await open({
    uprightJudge: {
      async judge() {
        asked += 1;
        throw Object.assign(new Error('broken'), { stopped: true });
      },
      async rest() { rested(); },
    },
  });
  await library.sync();
  await resting;
  assert.equal(asked, 1);
  assert.equal(library.items().length, 2);
});
