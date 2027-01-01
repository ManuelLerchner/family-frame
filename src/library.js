import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { log as defaultLog } from './log.js';
import { EXTENSION, prepare as prepareForTablet } from './prepare.js';

const keyOf = ({ id, version, kind }) => createHash('sha256').update(`${id}\0${version}\0${kind}`).digest('hex').slice(0, 32);

// Pictures in this top-level folder are people's map icons, named after them: "Anna.jpg".
const ICON_FOLDER = 'icons';

function withIcons(item) {
  const isIcon = item.kind === 'photo' && item.folders.length === 1 && item.folders[0].toLowerCase() === ICON_FOLDER;
  return isIcon ? { ...item, kind: 'icon' } : item;
}

export async function openLibrary({ source, cacheDir, prepare = prepareForTablet, log = defaultLog, now = Date.now }) {
  await mkdir(cacheDir, { recursive: true });
  const manifestFile = path.join(cacheDir, 'manifest.json');
  let items = await readManifest(manifestFile);
  let running = null;
  let syncedAt = null;
  let failed = false;
  let skipped = [];
  // Unreadable files stay skipped until restart; otherwise each sync would download them again.
  const unreadable = new Set();

  async function save(next) {
    const temporary = `${manifestFile}.tmp`;
    await writeFile(temporary, JSON.stringify(next));
    await rename(temporary, manifestFile);
    items = next;
  }

  async function add(listed, key) {
    const input = path.join(cacheDir, `${key}.download`);
    try {
      await source.download(listed.id, input);
      try {
        return await prepare({ kind: listed.kind, input, output: path.join(cacheDir, key) });
      } catch (error) {
        unreadable.add(key);
        throw error;
      }
    } finally {
      await rm(input, { force: true });
    }
  }

  async function syncOnce() {
    // Photos first: converting one video can take longer than a whole folder of photos.
    const listing = (await source.list()).map(withIcons).sort((a, b) => (a.kind === 'video') - (b.kind === 'video'));
    const cached = new Map(items.map((item) => [item.key, item]));
    const previousById = new Map(items.map((item) => [item.id, item]));
    const next = [];
    const unusable = [];
    let added = 0;

    for (const listed of listing) {
      const key = keyOf(listed);
      const { id, name, kind, folders, taken } = listed;
      const details = { id, key, name, kind, folders, taken, file: key + EXTENSION[kind], backdrop: `${key}-bg.jpg` };
      if (cached.has(key)) {
        next.push({ ...cached.get(key), ...details });
        continue;
      }
      const started = now();
      try {
        if (unreadable.has(key)) throw new Error('unreadable, restart to retry');
        next.push({ ...details, ...await add(listed, key) });
        added += 1;
        log.info('file_added', { kind, seconds: (now() - started) / 1000 });
        // Lets a long first import appear on the tablet one by one.
        items = [...items, next.at(-1)];
      } catch (error) {
        unusable.push({ name, reason: error.message });
        log.warn('file_skipped', { kind, name, reason: error.message });
        if (previousById.has(id)) next.push(previousById.get(id));
      }
    }

    await save(next);
    const keep = new Set(['manifest.json', ...next.flatMap(({ file, backdrop }) => [file, backdrop])]);
    for (const name of await readdir(cacheDir)) {
      if (!keep.has(name)) await rm(path.join(cacheDir, name), { force: true });
    }
    skipped = unusable;
    return { total: next.length, added, failed: unusable.length };
  }

  return {
    items: () => items.filter(({ kind }) => kind !== 'icon'),
    iconOf(person) {
      const named = (item) => path.parse(item.name).name.trim().normalize().toLowerCase() === person.normalize().toLowerCase();
      return items.find((item) => item.kind === 'icon' && named(item)) ?? null;
    },
    sync() {
      const started = now();
      running ??= syncOnce()
        .then((result) => {
          syncedAt = now();
          failed = false;
          log.info('sync_finished', { ...result, seconds: (syncedAt - started) / 1000 });
          return result;
        }, (error) => {
          failed = true;
          log.error('sync_failed', { reason: error.message });
          throw error;
        })
        .finally(() => { running = null; });
      return running;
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

async function readManifest(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}
