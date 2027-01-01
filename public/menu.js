// ES5 on purpose: the tablet's browser engine may be very old.
// actions: { view(name), folder(path), setting(name, value), sync(), sleep() }
window.createMenu = function (settings, actions) {
  var IDLE_MS = 45000;
  var menu = document.getElementById('menu');
  var folders = document.getElementById('folders');
  var form = document.getElementById('settings');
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

  function folderCard(path, label, items) {
    var card = document.createElement('button');
    card.type = 'button';
    var active = settings.values.view !== 'map' && JSON.stringify(path) === JSON.stringify(settings.values.folder);
    card.className = 'card folder' + (active ? ' active' : '');
    // The blurred backdrop is tiny, so even many folders open quickly.
    if (items.length) card.style.backgroundImage = 'linear-gradient(rgba(0,0,0,.3), rgba(0,0,0,.3)), url(' + items[0].backdrop + ')';
    var name = document.createElement('strong');
    name.textContent = label;
    var detail = document.createElement('span');
    detail.textContent = (path.length > 1 ? 'in ' + path.slice(0, -1).join(' › ') + ' · ' : '') + items.length;
    card.appendChild(name);
    card.appendChild(detail);
    onClick(card, function () { actions.folder(path); });
    folders.appendChild(card);
  }

  function drawFolders(items) {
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
    folderCard([], 'Everything', items);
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
        folderCard(folder.path, folder.path[folder.path.length - 1], folder.items);
      });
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
    select.addEventListener('change', function () { actions.setting(field.name, Number(select.value)); });
    row.appendChild(select);
    form.appendChild(row);
  });

  var views = Array.prototype.slice.call(menu.querySelectorAll('[data-view]'));
  views.forEach(function (button) {
    onClick(button, function () { actions.view(button.getAttribute('data-view')); });
  });
  onClick(document.getElementById('sleep-now'), actions.sleep);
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

  function count(items, kind) {
    return items.filter(function (item) { return item.kind === kind; }).length;
  }

  return {
    close: close,
    syncing: function () { document.getElementById('sync-now').disabled = true; },
    showSource: function (data) {
      document.getElementById('status').hidden = !data.source;
      if (!data.source) return;
      var sync = data.sync;
      var last = sync.secondsAgo === null ? 'not yet' : ago(sync.secondsAgo);
      var rows = [
        ['Folder', link(data.source.folder.name || 'Open', data.source.folder.url)],
        ['Content', count(data.items, 'photo') + ' photos, ' + count(data.items, 'video') + ' videos'],
        ['Last synced', sync.running ? 'syncing now…' : sync.failed ? last + ' (the latest attempt failed)' : last],
        ['Checks for changes', 'every ' + data.source.syncMinutes + ' min']
      ];
      sync.skipped.forEach(function (file) { rows.push(['Could not read', file.name]); });
      fill(document.getElementById('drive-status'), rows);
      document.getElementById('sync-now').disabled = sync.running;
    },
    showPeople: function (people) {
      fill(document.getElementById('phone-status'), people.map(function (person) {
        var last = person.track[person.track.length - 1];
        return [person.name, last ? ago(Date.now() / 1000 - last[2]) : 'none in the last 24 hours'];
      }));
    },
    open: function (items) {
      drawFolders(items);
      views.forEach(function (button) {
        button.className = 'card' + (button.getAttribute('data-view') === settings.values.view ? ' active' : '');
      });
      menu.querySelector('details').open = false;
      menu.className = 'open';
      document.getElementById('menu-box').scrollTop = 0;
      keepOpen();
    }
  };
};
