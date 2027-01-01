// ES5 on purpose: the tablet's browser engine may be very old.
// actions: { view(name), folder(path), setting(name, value), next(), sleep() }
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

  function folderButton(path, label, count) {
    var button = document.createElement('button');
    button.type = 'button';
    button.textContent = label + ' (' + count + ')';
    var indent = Math.max(0, path.length - 1) * 20 + 'px';
    button.style.marginLeft = indent;
    button.style.width = 'calc(100% - ' + indent + ')';
    var active = settings.values.view === 'photos' && JSON.stringify(path) === JSON.stringify(settings.values.folder);
    button.className = active ? 'active' : '';
    onClick(button, function () { actions.folder(path); });
    folders.appendChild(button);
  }

  function drawFolders(items) {
    var found = {};
    items.forEach(function (item) {
      for (var depth = 1; depth <= item.folders.length; depth++) {
        var path = item.folders.slice(0, depth);
        var key = JSON.stringify(path);
        found[key] = found[key] || { path: path, count: 0 };
        found[key].count += 1;
      }
    });
    folders.textContent = '';
    folderButton([], 'Everything', items.length);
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
        folderButton(folder.path, folder.path[folder.path.length - 1], folder.count);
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
  onClick(document.getElementById('next'), actions.next);
  onClick(document.getElementById('sleep-now'), actions.sleep);
  onClick(document.getElementById('close'), function () {});
  menu.addEventListener('click', function (event) {
    if (event.target === menu) close();
    else if (menu.className) keepOpen();
  });
  document.addEventListener('keydown', function (event) { if (event.key === 'Escape') close(); });

  return {
    close: close,
    open: function (items) {
      drawFolders(items);
      views.forEach(function (button) {
        button.className = button.getAttribute('data-view') === settings.values.view ? 'active' : '';
      });
      menu.className = 'open';
      keepOpen();
    }
  };
};
