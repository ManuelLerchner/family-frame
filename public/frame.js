// ES5 on purpose: the tablet's browser engine may be very old.
(function () {
  var WAKE_MS = 5 * 60 * 1000;
  var LONG_PRESS_MS = 600;
  var LONG_PRESS_SLACK = 12;
  var panels = ['slides', 'map'];
  var caption = document.getElementById('caption');
  var message = document.getElementById('message');
  var sleepScreen = document.getElementById('sleep');
  var settings = window.createSettings();
  var media = [];
  var version = null;
  var syncTimer = null;
  var asleep = false;
  var sleepUntilTapped = false;
  var awakeUntil = 0;
  var lastTouch = Date.now();

  var map = window.createMap(document.getElementById('map'), settings, {
    onCaption: function (text) { reveal('map', text); },
    onTouch: function (seconds) { slideshow.wait(seconds); }
  });
  var slideshow = window.createSlideshow(document.getElementById('slides'), settings, {
    onSlide: function (text) {
      map.stop();
      reveal('slides', text);
    },
    hasMap: map.hasPeople,
    onMap: map.start,
    onEmpty: function () { reveal('slides', '', 'No photos yet'); }
  });
  var menu = window.createMenu(settings, {
    view: function (name) { show(name, settings.values.folder); },
    folder: function (path) { show(settings.values.view === 'map' ? 'mixed' : settings.values.view, path); },
    setting: function (name, value) {
      settings.set(name, value);
      if (name === 'videos') updateSlideshow();
      checkSleep();
    },
    sync: function () {
      menu.showSync({ running: true });
      var request = new XMLHttpRequest();
      request.open('POST', '/api/sync');
      request.onloadend = refreshMedia;
      request.send();
    },
    sleep: function () {
      sleepUntilTapped = true;
      checkSleep();
    }
  });

  function show(view, folder) {
    settings.set('view', view);
    settings.set('folder', folder);
    updateSlideshow();
    restart();
  }

  function reveal(name, captionText, messageText) {
    panels.forEach(function (panel) {
      document.getElementById(panel).className = 'panel' + (panel === name ? ' visible' : '');
    });
    caption.textContent = captionText;
    message.textContent = messageText || '';
  }

  function restart() {
    slideshow.stop();
    map.stop();
    if (asleep) return;
    if (settings.values.view === 'map') map.start();
    else slideshow.start();
  }

  function checkSleep() {
    var now = new Date();
    var next = sleepUntilTapped || (settings.asleepAt(now) && now.getTime() > awakeUntil);
    if (next === asleep) return;
    asleep = next;
    sleepScreen.className = asleep ? 'on' : '';
    if (asleep) menu.close();
    restart();
  }

  // Whatever someone picked, the frame ends up mixing everything again.
  function resetWhenIdle() {
    var values = settings.values;
    var changed = values.view !== 'mixed' || values.folder.length > 0;
    if (changed && values.resetMinutes && Date.now() - lastTouch >= values.resetMinutes * 60000) show('mixed', []);
  }

  function openMenu() {
    menu.open(playable());
    refreshMedia();
  }

  function onLongPress(element, action) {
    var timer = null;
    var start = null;
    var fired = false;

    function point(event) { return event.touches ? event.touches[0] : event; }
    function cancel() { clearTimeout(timer); }

    function press(event) {
      cancel();
      fired = false;
      // Two fingers are a pinch.
      if (event.touches ? event.touches.length > 1 : event.button !== 0) return;
      start = { x: point(event).clientX, y: point(event).clientY };
      timer = setTimeout(function () {
        fired = true;
        action();
      }, LONG_PRESS_MS);
    }

    function move(event) {
      if (!start) return;
      var far = Math.abs(point(event).clientX - start.x) > LONG_PRESS_SLACK
        || Math.abs(point(event).clientY - start.y) > LONG_PRESS_SLACK;
      if (far) cancel();
    }

    element.addEventListener('touchstart', press, { passive: true });
    element.addEventListener('touchmove', move, { passive: true });
    element.addEventListener('touchcancel', cancel);
    element.addEventListener('touchend', function (event) {
      cancel();
      // Otherwise letting go would also count as a tap.
      if (fired && event.cancelable) event.preventDefault();
      fired = false;
    });
    element.addEventListener('mousedown', press);
    element.addEventListener('mousemove', move);
    document.addEventListener('mouseup', function () {
      cancel();
      // The click of this same press comes first; later clicks must get through.
      setTimeout(function () { fired = false; }, 0);
    });
    document.addEventListener('click', function (event) {
      if (!fired) return;
      fired = false;
      event.stopPropagation();
    }, true);
    // The browser's own long-press menu would cover ours.
    element.addEventListener('contextmenu', function (event) { event.preventDefault(); });
  }

  function inFolder(item, folder) {
    return folder.every(function (name, index) { return item.folders[index] === name; });
  }

  function playable() {
    return media.filter(function (item) { return settings.values.videos || item.kind !== 'video'; });
  }

  function updateSlideshow() {
    var all = playable();
    var chosen = all.filter(function (item) { return inFolder(item, settings.values.folder); });
    // A deleted or emptied folder falls back to everything instead of a blank screen.
    slideshow.setItems(chosen.length ? chosen : all);
  }

  function getJson(url, done) {
    var request = new XMLHttpRequest();
    request.open('GET', url);
    request.timeout = 15000;
    request.onload = function () {
      var data = null;
      if (request.status === 200) {
        try { data = JSON.parse(request.responseText); } catch (ignored) { /* retried on the next refresh */ }
      }
      if (data) done(data);
    };
    request.send();
  }

  function refreshMedia() {
    getJson('/api/media', function (data) {
      if (version && version !== data.version) location.reload();
      version = data.version;
      media = data.items;
      document.getElementById('demo').hidden = !data.demo;
      document.getElementById('log-in').hidden = !data.canLogIn;
      document.getElementById('sync').hidden = data.demo;
      menu.showSync(data.sync);
      updateSlideshow();
      // Follows a sync closely, so new photos and the status appear as they come.
      clearTimeout(syncTimer);
      if (data.sync.running) syncTimer = setTimeout(refreshMedia, 2000);
    });
  }

  function refreshLocations() {
    getJson('/api/locations', map.update);
  }

  // Capturing, because the menu keeps its events to itself.
  ['mousedown', 'touchstart', 'wheel', 'change'].forEach(function (type) {
    document.addEventListener(type, function () { lastTouch = Date.now(); }, { capture: true, passive: true });
  });
  sleepScreen.addEventListener('click', function () {
    sleepUntilTapped = false;
    awakeUntil = Date.now() + WAKE_MS;
    checkSleep();
  });
  document.getElementById('slides').addEventListener('click', function (event) {
    // Skipping is the common wish, so it gets the larger area.
    if (event.clientX < window.innerWidth / 3) slideshow.back();
    else slideshow.next();
  });
  document.getElementById('menu-button').addEventListener('click', openMenu);
  onLongPress(document.getElementById('slides'), openMenu);
  onLongPress(document.getElementById('map'), openMenu);

  setInterval(refreshMedia, 30000);
  setInterval(refreshLocations, 30000);
  setInterval(function () {
    checkSleep();
    resetWhenIdle();
  }, 10000);
  refreshMedia();
  refreshLocations();
  checkSleep();
  restart();
})();
