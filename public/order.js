// ES5 on purpose: the tablet's browser engine may be very old.
// Decides which picture comes next:
// - A folder's share grows with the square root of its size, so large ones do not drown small ones.
// - A folder's turns are spaced evenly with some jitter, like Spotify spaces the songs of an artist.
// - Within a folder, pictures never shown come first, then those not seen for longest.
// - Pictures that look like a recent one, or were taken with it, wait.
// storage: { load() -> text, save(text) }
window.createOrder = function (storage, random) {
  // About an hour at 12 s per picture.
  var MIN_GAP = 300;
  var APART = 50;
  var TRIES = 10;
  var JITTER = 0.3;
  var SAME_MOMENT_MS = 2 * 60 * 1000;
  // Measured on 1,104 family pictures: finds all near copies and a third of the series, 1 % by mistake.
  var ALIKE = 1.9;
  // Less writing to the tablet's memory; a reload forgets at most this many.
  var SAVE_EVERY = 5;
  var MAX_REMEMBERED = 20000;

  // Oldest first, each picture once.
  var history = (storage.load() || '').split(' ').filter(Boolean);
  var unsaved = 0;
  var items = [];
  var folders = {};
  var clock = 0;

  // The first characters of the file name, which is a hash.
  function idOf(item) { return item.url.split('/').pop().slice(0, 10); }

  function parseLook(look) {
    return look ? look.split('').map(function (digit) { return parseInt(digit, 16); }) : null;
  }

  function parseMoment(taken) {
    var match = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(taken || '');
    return match ? Date.UTC(match[1], match[2] - 1, match[3], match[4], match[5], match[6]) : null;
  }

  function alike(a, b) {
    if (a.moment !== null && b.moment !== null && Math.abs(a.moment - b.moment) <= SAME_MOMENT_MS) return true;
    if (!a.look || !b.look) return false;
    var sum = 0;
    for (var i = 0; i < a.look.length; i++) sum += (a.look[i] - b.look[i]) * (a.look[i] - b.look[i]);
    return Math.sqrt(sum / a.look.length) <= ALIKE;
  }

  function setItems(list) {
    var sizes = {};
    items = list.map(function (item) {
      var folder = JSON.stringify(item.folders);
      sizes[folder] = (sizes[folder] || 0) + 1;
      return { item: item, id: idOf(item), folder: folder, look: parseLook(item.look), moment: parseMoment(item.taken) };
    });
    var next = {};
    Object.keys(sizes).forEach(function (folder) {
      var pause = 1 / Math.sqrt(sizes[folder]);
      // A random start, or every reload would begin with the same folders.
      next[folder] = { pause: pause, due: folders[folder] ? folders[folder].due : clock + random() * pause };
    });
    folders = next;
  }

  function next() {
    if (!items.length) return null;
    var rank = {};
    history.forEach(function (id, index) { rank[id] = index; });
    var seen = items.filter(function (entry) { return rank[entry.id] !== undefined; })
      .sort(function (a, b) { return rank[a.id] - rank[b.id]; });
    var gap = Math.min(MIN_GAP, Math.floor(items.length / 2));
    var rested = seen.slice(0, Math.max(0, seen.length - gap));
    var recent = seen.slice(-Math.min(APART, gap));

    var pools = {};
    var size = {};
    items.forEach(function (entry) {
      size[entry.folder] = (size[entry.folder] || 0) + 1;
      if (rank[entry.id] === undefined) (pools[entry.folder] = pools[entry.folder] || []).push(entry);
    });
    rested.forEach(function (entry) {
      var pool = pools[entry.folder];
      if (pool && rank[pool[0].id] === undefined) return;
      // Choosing among the oldest quarter keeps a second pass from repeating the first one's order.
      if (!pool) pools[entry.folder] = [entry];
      else if (pool.length < size[entry.folder] / 4) pool.push(entry);
    });

    var folder = Object.keys(pools).reduce(function (best, name) {
      return best === null || folders[name].due < folders[best].due ? name : best;
    }, null);
    clock = Math.max(clock, folders[folder].due);
    folders[folder].due = clock + folders[folder].pause * (1 + JITTER * (2 * random() - 1));
    return choose(pools[folder], recent).item;
  }

  function choose(pool, recent) {
    var best = null;
    var fewest = Infinity;
    for (var i = 0; i < TRIES && fewest; i++) {
      var entry = pool[Math.floor(random() * pool.length)];
      var count = recent.filter(function (other) { return alike(entry, other); }).length;
      if (count < fewest) {
        best = entry;
        fewest = count;
      }
    }
    return best;
  }

  return {
    setItems: setItems,
    next: next,
    shown: function (item) {
      var id = idOf(item);
      var index = history.lastIndexOf(id);
      if (index >= 0) history.splice(index, 1);
      history.push(id);
      if (history.length > MAX_REMEMBERED) history.shift();
      unsaved += 1;
      if (unsaved < SAVE_EVERY) return;
      unsaved = 0;
      storage.save(history.join(' '));
    }
  };
};
