import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { log as defaultLog } from './log.js';
import { describeLook, EXTENSION, prepare as prepareForTablet, turn as turnFile } from './prepare.js';
import { createSelection } from './selection.js';

const MANIFEST = 'manifest.json';
const HISTORY = 'history.json';
const TURNS = 'turns.json';
// A long import pauses this often to look for new uploads and deleted files.
const ROUND_MS = 5 * 60_000;

const keyOf = ({ id, version, kind }) => createHash('sha256').update(`${id}\0${version}\0${kind}`).digest('hex').slice(0, 32);

// Turned files get another name, because browsers keep the old one for a year.
const baseName = (key, turns) => (turns ? `${key}-r${turns}` : key);

// Keeps up to `size` prepared files of the source in `cacheDir` and swaps some of them every hour.
export async function openLibrary({
  source, cacheDir, size = 5000, swapsPerHour = 10, prepare = prepareForTablet, look = describeLook, turn = turnFile,
  uprightJudge = null, log = defaultLog, now = Date.now,
}) {
  await mkdir(cacheDir, { recursive: true });
  const selection = createSelection({ size, swapsPerHour, now });
  let items = await readJson(path.join(cacheDir, MANIFEST), []);
  // When each file was last fetched, 0 for never. Null until the first sync, when nothing counts as a new upload.
  let history = await readJson(path.join(cacheDir, HISTORY), null);
  // Clockwise quarter turns by key, 0 if a photo was judged upright. Outlives the cached file.
  const turns = await readJson(path.join(cacheDir, TURNS), {});
  const unjudgeable = new Set();
  let straightening = false;
  let lastChange = Promise.resolve();
  let listing = null;
  let running = null;
  let syncedAt = null;
  let failed = false;
  let skipped = [];
  // Unreadable files stay skipped until restart; otherwise each sync would download them again.
  const unreadable = new Map();

  // Syncing and turning both change the files and the list, so they take turns.
  function exclusive(change) {
    const result = lastChange.then(change);
    lastChange = result.catch(() => { /* the caller handles it */ });
    return result;
  }

  async function write(name, value) {
    const temporary = path.join(cacheDir, `${name}.tmp`);
    await writeFile(temporary, JSON.stringify(value));
    await rename(temporary, path.join(cacheDir, name));
  }

  const save = (update) => exclusive(async () => {
    const next = await update(items);
    await write(MANIFEST, next);
    items = next;
  });

  async function add(listed) {
    const input = path.join(cacheDir, `${listed.key}.download`);
    try {
      await source.download(listed.id, input);
      try {
        const dimensions = await prepare({ kind: listed.kind, input, output: path.join(cacheDir, listed.key) });
        const files = { file: listed.key + EXTENSION[listed.kind], backdrop: `${listed.key}-bg.jpg` };
        return turns[listed.key] ? await turned(listed.key, files.file, turns[listed.key]) : { ...files, ...dimensions };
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
    await save(async (current) => {
      const next = [];
      for (const item of current) next.push(item.look === undefined ? { ...item, look: await lookOf(item) } : item);
      return next;
    });
  }

  // `total` counts from the original, `quarters` from `file`.
  async function turned(key, file, total, quarters = total) {
    const name = baseName(key, total);
    const dimensions = await turn({ input: path.join(cacheDir, file), output: path.join(cacheDir, name), quarters });
    return { file: `${name}.jpg`, backdrop: `${name}-bg.jpg`, ...dimensions };
  }

  // The old file stays until the next sync, because a tablet may be about to show it.
  async function turnPhoto(key, quarters, by) {
    let done = false;
    await save(async (current) => {
      const item = current.find((each) => each.key === key && each.kind === 'photo');
      // A person's choice beats a judgement that was still running.
      if (!item || (by === 'model' && key in turns)) return current;
      const total = ((turns[key] ?? 0) + quarters) % 4;
      const next = quarters ? { ...item, ...await turned(key, item.file, total, quarters) } : item;
      if (quarters) next.look = await lookOf(next);
      turns[key] = total;
      await write(TURNS, turns);
      done = true;
      return current.map((each) => (each === item ? next : each));
    });
    if (done && quarters) log.info('photo_turned', { quarters, by });
    return done;
  }

  // Runs beside the slideshow: photos appear at once and are turned a little later.
  async function straighten() {
    if (!uprightJudge || straightening) return;
    straightening = true;
    const started = now();
    let judged = 0;
    try {
      for (;;) {
        if (running) {
          // Converting photos needs the memory.
          await uprightJudge.rest();
          await running.catch(() => { /* logged by sync */ });
        }
        const item = items.find(({ key, kind }) => kind === 'photo' && !(key in turns) && !unjudgeable.has(key));
        if (!item) break;
        try {
          await turnPhoto(item.key, await uprightJudge.judge(path.join(cacheDir, item.file)), 'model');
          judged += 1;
        } catch (error) {
          log.warn('judging_failed', { name: item.name, reason: error.message });
          // Tried again after the next sync.
          if (error.stopped) break;
          unjudgeable.add(item.key);
        }
      }
    } finally {
      straightening = false;
      await uprightJudge.rest();
      if (judged) log.info('photos_judged', { judged, seconds: (now() - started) / 1000 });
    }
  }

  // Applies deletions, moves and renames, which need no download.
  async function refresh() {
    listing = (await source.list()).map((file) => ({ ...file, key: keyOf(file) }));
    const byKey = new Map(listing.map((file) => [file.key, file]));
    const idOfCached = new Set(items.filter(({ key }) => byKey.has(key)).map(({ id }) => id));
    const listedIds = new Set(listing.map(({ id }) => id));
    await save((current) => current.flatMap((item) => {
      const file = byKey.get(item.key);
      if (file) return [{ ...item, name: file.name, folders: file.folders, taken: file.taken }];
      // A replaced file keeps its old picture until the new one is ready.
      return listedIds.has(item.id) && !idOfCached.has(item.id) ? [item] : [];
    }));

    // Only after CACHE_FILES was lowered.
    if (items.length > size) await save((current) => [...current].sort((a, b) => (b.since ?? 0) - (a.since ?? 0)).slice(0, size));

    const cached = new Map(items.map((item) => [item.key, item.since ?? 0]));
    const previous = history;
    history = {};
    const uploads = [];
    for (const { key } of listing) {
      if (previous && !(key in previous) && !cached.has(key) && uploads.length < size) uploads.push(key);
      else history[key] = cached.get(key) ?? previous?.[key] ?? 0;
    }
    for (const key of Object.keys(turns)) if (!byKey.has(key)) delete turns[key];
    return new Set(uploads);
  }

  // Returns the bytes in use.
  async function removeUnused() {
    const keep = new Set([MANIFEST, HISTORY, TURNS, ...items.flatMap(({ file, backdrop }) => [file, backdrop])]);
    let bytes = 0;
    for (const name of await readdir(cacheDir)) {
      const file = path.join(cacheDir, name);
      if (keep.has(name)) bytes += (await stat(file)).size;
      else await rm(file, { force: true });
    }
    return bytes;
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
        const item = { id, key, name, kind, folders, taken, ...await add(choice.file), since: now() };
        item.look = await lookOf(item);
        // Saved one by one, so the tablet shows each at once and an import continues after a restart.
        await save((current) => [...current.filter((old) => old.id !== id && old.key !== choice.replaces?.key), item]);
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
    const bytes = await exclusive(removeUnused);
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
      .finally(() => {
        running = null;
        straighten();
      });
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
    // One more clockwise quarter turn, by hand. Resolves to false if there is no such photo.
    turn: (key) => turnPhoto(key, 1, 'person'),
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
