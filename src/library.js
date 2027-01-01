import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { log as defaultLog } from './log.js';
import { describeLook, EXTENSION, prepare as prepareForTablet } from './prepare.js';
import { createSelection } from './selection.js';

const MANIFEST = 'manifest.json';
const HISTORY = 'history.json';
// A long import pauses this often to look for new uploads and deleted files.
const ROUND_MS = 5 * 60_000;

const keyOf = ({ id, version, kind }) => createHash('sha256').update(`${id}\0${version}\0${kind}`).digest('hex').slice(0, 32);

// Keeps up to `size` prepared files of the source in `cacheDir` and swaps some of them every hour.
export async function openLibrary({
  source, cacheDir, size = 5000, swapsPerHour = 10, prepare = prepareForTablet, look = describeLook, log = defaultLog, now = Date.now,
}) {
  await mkdir(cacheDir, { recursive: true });
  const selection = createSelection({ size, swapsPerHour, now });
  let items = await readJson(path.join(cacheDir, MANIFEST), []);
  // When each file was last fetched, 0 for never. Null until the first sync, when nothing counts as a new upload.
  let history = await readJson(path.join(cacheDir, HISTORY), null);
  let listing = null;
  let running = null;
  let syncedAt = null;
  let failed = false;
  let skipped = [];
  // Unreadable files stay skipped until restart; otherwise each sync would download them again.
  const unreadable = new Map();

  async function write(name, value) {
    const temporary = path.join(cacheDir, `${name}.tmp`);
    await writeFile(temporary, JSON.stringify(value));
    await rename(temporary, path.join(cacheDir, name));
  }

  async function save(next) {
    await write(MANIFEST, next);
    items = next;
  }

  async function add(listed) {
    const input = path.join(cacheDir, `${listed.key}.download`);
    try {
      await source.download(listed.id, input);
      try {
        return await prepare({ kind: listed.kind, input, output: path.join(cacheDir, listed.key) });
      } catch (error) {
        unreadable.set(listed.key, error.message);
        throw error;
      }
    } finally {
      await rm(input, { force: true });
    }
  }

  // Only for spacing similar pictures, so a failure must not cost the picture.
  const lookOf = ({ backdrop }) => look(path.join(cacheDir, backdrop)).catch(() => null);

  // Files cached before looks existed.
  async function addMissingLooks() {
    if (items.every((item) => item.look !== undefined)) return;
    const next = [];
    for (const item of items) next.push(item.look === undefined ? { ...item, look: await lookOf(item) } : item);
    await save(next);
  }

  // Applies deletions, moves and renames, which need no download.
  async function refresh() {
    listing = (await source.list()).map((file) => ({ ...file, key: keyOf(file) }));
    const byKey = new Map(listing.map((file) => [file.key, file]));
    const idOfCached = new Set(items.filter(({ key }) => byKey.has(key)).map(({ id }) => id));
    const listedIds = new Set(listing.map(({ id }) => id));
    await save(items.flatMap((item) => {
      const file = byKey.get(item.key);
      if (file) return [{ ...item, name: file.name, folders: file.folders, taken: file.taken }];
      // A replaced file keeps its old picture until the new one is ready.
      return listedIds.has(item.id) && !idOfCached.has(item.id) ? [item] : [];
    }));

    // Only after CACHE_FILES was lowered.
    if (items.length > size) await save([...items].sort((a, b) => (b.since ?? 0) - (a.since ?? 0)).slice(0, size));

    const cached = new Map(items.map((item) => [item.key, item.since ?? 0]));
    const previous = history;
    history = {};
    const uploads = [];
    for (const { key } of listing) {
      if (previous && !(key in previous) && !cached.has(key) && uploads.length < size) uploads.push(key);
      else history[key] = cached.get(key) ?? previous?.[key] ?? 0;
    }
    return new Set(uploads);
  }

  async function syncOnce() {
    const uploads = await refresh();
    await addMissingLooks();
    const roundEnds = now() + ROUND_MS;
    const failures = new Map();
    let added = 0;
    let more = false;

    selection.startRound();
    for (;;) {
      const candidates = listing.filter(({ key }) => !unreadable.has(key) && !failures.has(key));
      const choice = selection.next({ candidates, items, uploads, history });
      if (!choice) break;
      if (now() >= roundEnds) {
        more = true;
        break;
      }
      const { key, id, name, kind, folders, taken } = choice.file;
      const started = now();
      try {
        const dimensions = await add(choice.file);
        const item = { id, key, name, kind, folders, taken, file: key + EXTENSION[kind], backdrop: `${key}-bg.jpg`, since: now(), ...dimensions };
        item.look = await lookOf(item);
        // Saved one by one, so the tablet shows each at once and an import continues after a restart.
        await save([...items.filter((old) => old.id !== id && old.key !== choice.replaces?.key), item]);
        history[key] = item.since;
        added += 1;
        log.info('file_added', { kind, seconds: (now() - started) / 1000 });
      } catch (error) {
        failures.set(key, error.message);
        log.warn('file_skipped', { kind, name, reason: error.message });
      }
      uploads.delete(key);
    }

    await write(HISTORY, history);
    const keep = new Set([MANIFEST, HISTORY, ...items.flatMap(({ file, backdrop }) => [file, backdrop])]);
    let bytes = 0;
    for (const name of await readdir(cacheDir)) {
      const file = path.join(cacheDir, name);
      if (keep.has(name)) bytes += (await stat(file)).size;
      else await rm(file, { force: true });
    }
    skipped = listing.filter(({ key }) => unreadable.has(key) || failures.has(key))
      .map(({ key, name }) => ({ name, reason: unreadable.get(key) ?? failures.get(key) }));
    return { total: listing.length, cached: items.length, added, failed: skipped.length, bytes, more };
  }

  function sync() {
    const started = now();
    running ??= syncOnce()
      .then((result) => {
        syncedAt = now();
        failed = false;
        const { more, ...fields } = result;
        log.info('sync_finished', { ...fields, seconds: (syncedAt - started) / 1000 });
        return result;
      }, (error) => {
        failed = true;
        log.error('sync_failed', { reason: error.message });
        throw error;
      })
      .finally(() => { running = null; });
    return running;
  }

  return {
    items: () => items,
    // What the source holds, ready or not: [{ folders, photo, video }]. Null before the first sync.
    totals() {
      if (!listing) return null;
      const totals = new Map();
      for (const { folders, kind } of listing) {
        const folder = JSON.stringify(folders);
        if (!totals.has(folder)) totals.set(folder, { folders, photo: 0, video: 0 });
        totals.get(folder)[kind] += 1;
      }
      return [...totals.values()];
    },
    sync,
    // Fetches more of the folder someone is looking at. An empty path ends that.
    focus(folders) {
      selection.focus(folders);
      return folders.length ? sync() : Promise.resolve();
    },
    // An age instead of a time, because a tablet's clock can be wrong.
    syncStatus: () => ({
      running: running !== null,
      failed,
      skipped,
      secondsAgo: syncedAt === null ? null : Math.round((now() - syncedAt) / 1000),
    }),
  };
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}
