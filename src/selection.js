const HOUR_MS = 3600_000;
// A phone that closes the page never says so.
const FOCUS_MS = 15 * 60_000;
// Every folder keeps at least this many, if it has them, so none looks empty.
const FOLDER_MINIMUM = 10;

const folderOf = ({ folders }) => JSON.stringify(folders);
const oldest = (items) => items.reduce((best, item) => (!best || (item.since ?? 0) < (best.since ?? 0) ? item : best), null);

function countByFolder(files) {
  const counts = new Map();
  for (const file of files) counts.set(folderOf(file), (counts.get(folderOf(file)) ?? 0) + 1);
  return counts;
}

// Decides which file to fetch next and which one has to go for it.
export function createSelection({ size, swapsPerHour, now }) {
  let focused = [];
  let focusEnds = 0;
  let swapsLeft = 0;
  let swappedAt = now();

  return {
    focus(folders) {
      focused = folders;
      focusEnds = now() + FOCUS_MS;
    },

    startRound() {
      if (now() - swappedAt < HOUR_MS) return;
      swappedAt = now();
      swapsLeft = swapsPerHour;
    },

    // Returns { file, replaces }, or null when nothing needs to change.
    next({ candidates, items, uploads, history }) {
      const cachedKeys = new Set(items.map(({ key }) => key));
      const cachedIds = new Set(items.map(({ id }) => id));
      const missing = candidates.filter(({ key }) => !cachedKeys.has(key));
      if (!missing.length) return null;

      const available = countByFolder(candidates);
      const cached = countByFolder(items);
      const minimum = Math.min(FOLDER_MINIMUM, Math.floor(size / available.size));
      const cachedIn = (file) => cached.get(folderOf(file)) ?? 0;
      const share = (file) => cachedIn(file) / available.get(folderOf(file));
      const hasFocus = focused.length > 0 && now() < focusEnds;
      const inFocus = (file) => hasFocus && focused.every((name, index) => file.folders[index] === name);
      const full = items.length >= size;
      // Longest unseen first. Keys are hashes, so files never fetched come in random order.
      const longestUnseen = (a, b) => (history[a.key] ?? 0) - (history[b.key] ?? 0) || (a.key < b.key ? -1 : 1);
      const first = (files, compare = longestUnseen) => files.reduce((best, file) => (!best || compare(file, best) < 0 ? file : best), null);

      function take(file, mayGo) {
        // A new version takes the place of its old one.
        if (!full || cachedIds.has(file.id)) return { file, replaces: null };
        const replaces = oldest(items.filter(mayGo));
        return replaces && { file, replaces };
      }
      const spare = (item) => cachedIn(item) > minimum && !inFocus(item);

      const upload = missing.find(({ key }) => uploads.has(key));
      if (upload) return take(upload, spare) ?? take(upload, () => true);

      const wanted = first(missing.filter(inFocus));
      const forFocus = wanted && take(wanted, spare);
      if (forFocus) return forFocus;

      const neglected = first(missing.filter((file) => cachedIn(file) < minimum), (a, b) => cachedIn(a) - cachedIn(b) || longestUnseen(a, b));
      const forMinimum = neglected && take(neglected, spare);
      if (forMinimum) return forMinimum;

      if (!full) return take(first(missing, (a, b) => share(a) - share(b) || longestUnseen(a, b)));

      if (swapsLeft <= 0) return null;
      swapsLeft -= 1;
      const next = first(missing);
      // A folder at its minimum swaps within itself.
      return take(next, (item) => spare(item) || folderOf(item) === folderOf(next));
    },
  };
}
