import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const DAY = 24 * 3600;
const MAX_CLOCK_SKEW = 300;
// Bounds memory, and ignores a phone that reports the same moment twice.
const MIN_SPACING = 10;
// Cell-tower guesses are often kilometres off and would draw spikes into the path.
const MAX_ACCURACY_METRES = 1000;
const COLORS = ['#b5483a', '#3c6e8f', '#4f7d4a', '#8a5a9e', '#b07a1e', '#2f7f79'];

// Location source fed by OwnTracks. Positions older than 24 hours are deleted.
export async function openTracks({ file, phones, now = Date.now }) {
  await mkdir(path.dirname(file), { recursive: true });
  const saved = await readSaved(file);
  // Only configured phones are kept, so removing one also deletes its path.
  const tracks = new Map(phones.map(({ user }) => [user, saved[user] ?? []]));
  let dirty = Object.keys(saved).some((user) => !tracks.has(user));
  let saving = Promise.resolve();

  const seconds = () => Math.floor(now() / 1000);

  function prune() {
    for (const [user, track] of tracks) {
      const recent = track.filter(([, , time]) => time >= seconds() - DAY);
      if (recent.length !== track.length) {
        tracks.set(user, recent);
        dirty = true;
      }
    }
  }

  async function write() {
    prune();
    if (!dirty) return;
    dirty = false;
    try {
      await writeFile(`${file}.tmp`, JSON.stringify(Object.fromEntries(tracks)), { mode: 0o600 });
      await rename(`${file}.tmp`, file);
    } catch (error) {
      dirty = true;
      throw error;
    }
  }

  return {
    // Takes any OwnTracks message and returns whether it added a position.
    record(user, message) {
      if (message?._type !== 'location') return false;
      const { lat, lon, tst, acc } = message;
      const valid = Number.isFinite(lat) && Math.abs(lat) <= 90
        && Number.isFinite(lon) && Math.abs(lon) <= 180
        && Number.isInteger(tst) && tst >= seconds() - DAY && tst <= seconds() + MAX_CLOCK_SKEW
        && !(acc > MAX_ACCURACY_METRES);
      if (!valid) return false;

      // Positions queued while offline can arrive after newer ones.
      const track = tracks.get(user);
      const index = track.findLastIndex(([, , time]) => time <= tst) + 1;
      const tooClose = [track[index - 1], track[index]].some((point) => point && Math.abs(point[2] - tst) < MIN_SPACING);
      if (tooClose) return false;
      track.splice(index, 0, [lat, lon, tst]);
      dirty = true;
      return true;
    },

    async current() {
      prune();
      return phones.map(({ user, name }, index) => ({
        name, color: COLORS[index % COLORS.length], track: tracks.get(user),
      }));
    },

    save() {
      saving = saving.catch(() => {}).then(write);
      return saving;
    },
  };
}

async function readSaved(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}
