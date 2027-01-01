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

  function ago(seconds) {
    if (seconds < 60) return 'just now';
    var minutes = Math.round(seconds / 60);
    return minutes < 90 ? minutes + ' min ago' : Math.round(minutes / 60) + ' h ago';
  }

  return {
    close: close,
    showSync: function (sync) {
      var last = sync.secondsAgo === null ? 'Not synced yet' : 'Last synced ' + ago(sync.secondsAgo);
      document.getElementById('sync-status').textContent = sync.running ? 'Syncing photos…'
        : sync.failed ? 'Last sync failed · ' + last : last;
      document.getElementById('sync-now').disabled = sync.running;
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
