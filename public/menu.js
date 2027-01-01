// ES5 on purpose: the tablet's browser engine may be very old.
// actions: { folder(path), setting(name, value), sync(), sleep(), turn(item) }
window.createMenu = function (settings, actions) {
  var IDLE_MS = 45000;
  var menu = document.getElementById('menu');
  var folders = document.getElementById('folders');
  var form = document.getElementById('settings');
  var rows = {};
  var photo = null;
  var idle = null;

  function keepOpen() {
    clearTimeout(idle);
    idle = setTimeout(close, IDLE_MS);
  }

  function close() {
    clearTimeout(idle);
    menu.className = '';
  }

  function onClick(element, action) {
    element.addEventListener('click', function () {
      close();
      action();
    });
  }

  function folderCard(path, label, items, totals) {
    var card = document.createElement('button');
    card.type = 'button';
    var active = JSON.stringify(path) === JSON.stringify(settings.values.folder);
    card.className = 'card' + (active ? ' active' : '');
    // The blurred backdrop is tiny, so even many folders open quickly.
    if (items.length) card.style.backgroundImage = 'linear-gradient(rgba(0,0,0,.3), rgba(0,0,0,.3)), url(' + items[0].backdrop + ')';
    var name = document.createElement('strong');
    name.textContent = label;
    var detail = document.createElement('span');
    detail.textContent = (path.length > 1 ? 'in ' + path.slice(0, -1).join(' › ') + ' · ' : '') + amount(items.length, totalIn(path, totals));
    card.appendChild(name);
    card.appendChild(detail);
    onClick(card, function () { actions.folder(path); });
    folders.appendChild(card);
  }

  function inFolder(file, path) {
    return path.every(function (name, index) { return file.folders[index] === name; });
  }

  // Counts what Drive holds below a folder. Unknown until the server has synced once.
  function totalIn(path, totals) {
    return (totals || []).reduce(function (sum, folder) {
      return inFolder(folder, path) ? sum + folder.photo + (settings.values.videos ? folder.video : 0) : sum;
    }, 0);
  }

  function amount(ready, total) { return total > ready ? ready + ' of ' + total : String(ready); }

  function drawFolders(items, totals) {
    var found = {};
    items.forEach(function (item) {
      for (var depth = 1; depth <= item.folders.length; depth++) {
        var path = item.folders.slice(0, depth);
        var key = JSON.stringify(path);
        found[key] = found[key] || { path: path, items: [] };
        found[key].items.push(item);
      }
    });
    folders.textContent = '';
    folderCard([], 'Everything', items, totals);
    Object.keys(found)
      .map(function (key) { return found[key]; })
      .sort(function (a, b) {
        // Compares level by level, so subfolders stay below their parent.
        for (var i = 0; i < Math.min(a.path.length, b.path.length); i++) {
          if (a.path[i] !== b.path[i]) return a.path[i].localeCompare(b.path[i]) || (a.path[i] < b.path[i] ? -1 : 1);
        }
        return a.path.length - b.path.length;
      })
      .forEach(function (folder) {
        folderCard(folder.path, folder.path[folder.path.length - 1], folder.items, totals);
      });
  }

  function twoDigits(number) { return (number < 10 ? '0' : '') + number; }

  // Shows the device's own clock, because a wrong one shifts the sleeping hours.
  function drawSleep() {
    var values = settings.values;
    var now = new Date();
    var text = 'Photos run all night.';
    if (values.sleep && values.sleepFrom === values.sleepUntil) text = 'Both times are the same, so the screen never turns black.';
    else if (settings.asleepAt(now)) text = 'Turns black shortly after you close this menu, until ' + twoDigits(values.sleepUntil) + ':00. A tap shows photos for 5 minutes.';
    else if (values.sleep) text = 'Turns black at ' + twoDigits(values.sleepFrom) + ':00, until ' + twoDigits(values.sleepUntil) + ':00. A tap shows photos for 5 minutes.';
    rows.sleepFrom.hidden = rows.sleepUntil.hidden = !values.sleep;
    document.getElementById('sleep-note').textContent = text + ' It is now ' + twoDigits(now.getHours()) + ':' + twoDigits(now.getMinutes())
      + ' on this device. Settings apply to this device only.';
  }

  settings.fields.forEach(function (field) {
    var row = document.createElement('label');
    row.className = 'setting';
    row.appendChild(document.createTextNode(field.label));
    var select = document.createElement('select');
    field.options.forEach(function (option) {
      var element = document.createElement('option');
      element.value = option[0];
      element.textContent = option[1];
      select.appendChild(element);
    });
    select.value = settings.values[field.name];
    select.addEventListener('change', function () {
      actions.setting(field.name, Number(select.value));
      drawSleep();
    });
    row.appendChild(select);
    form.appendChild(row);
    rows[field.name] = row;
  });

  onClick(document.getElementById('sleep-now'), actions.sleep);
  onClick(document.getElementById('turn'), function () { actions.turn(photo); });
  onClick(document.getElementById('close'), function () {});
  menu.addEventListener('click', function (event) {
    if (event.target === menu) close();
    else if (menu.className) keepOpen();
  });
  document.addEventListener('keydown', function (event) { if (event.key === 'Escape') close(); });

  document.getElementById('sync-now').addEventListener('click', actions.sync);

  function fill(list, rows) {
    list.textContent = '';
    rows.forEach(function (row) {
      var line = document.createElement('div');
      var term = document.createElement('dt');
      var value = document.createElement('dd');
      term.textContent = row[0];
      if (typeof row[1] === 'string') value.textContent = row[1];
      else value.appendChild(row[1]);
      line.appendChild(term);
      line.appendChild(value);
      list.appendChild(line);
    });
  }

  function link(text, url) {
    var element = document.createElement('a');
    element.href = url;
    element.target = '_blank';
    element.rel = 'noopener';
    element.textContent = text;
    return element;
  }

  function ago(seconds) {
    var minutes = Math.round(seconds / 60);
    if (minutes < 2) return 'just now';
    return minutes < 90 ? minutes + ' min ago' : Math.round(minutes / 60) + ' h ago';
  }

  function sum(totals, kind) {
    return totals ? totals.reduce(function (all, folder) { return all + folder[kind]; }, 0) : 0;
  }

  return {
    close: close,
    isOpen: function () { return menu.className === 'open'; },
    syncing: function () { document.getElementById('sync-now').disabled = true; },
    showSource: function (data) {
      document.getElementById('status').hidden = !data.source;
      if (!data.source) return;
      var sync = data.sync;
      var last = sync.secondsAgo === null ? 'not yet' : ago(sync.secondsAgo);
      var rows = [
        ['Folder', link(data.source.folder.name || 'Open', data.source.folder.url)],
        ['Content', data.totals ? sum(data.totals, 'photo') + ' photos, ' + sum(data.totals, 'video') + ' videos' : 'not known yet'],
        ['Ready to show', amount(data.items.length, data.totals ? sum(data.totals, 'photo') + sum(data.totals, 'video') : 0)],
        ['Last synced', sync.running ? 'syncing now…' : sync.failed ? last + ' (the latest attempt failed)' : last],
        ['Checks for changes', 'every ' + data.source.syncMinutes + ' min']
      ];
      sync.skipped.forEach(function (file) { rows.push(['Could not read', file.name]); });
      fill(document.getElementById('drive-status'), rows);
      document.getElementById('sync-now').disabled = sync.running;
    },
    // `turnable` is the photo on screen. The slideshow goes on behind the menu, but the button keeps meaning this one.
    open: function (items, totals, turnable) {
      photo = turnable;
      document.getElementById('turn').hidden = !photo;
      drawFolders(items, totals);
      drawSleep();
      menu.querySelector('details').open = false;
      menu.className = 'open';
      document.getElementById('menu-box').scrollTop = 0;
      keepOpen();
    }
  };
};
