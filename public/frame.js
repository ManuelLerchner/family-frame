// ES5 on purpose: the tablet's browser engine may be very old.
(function () {
  var WAKE_MS = 5 * 60 * 1000;
  var panels = ['slides', 'map'];
  var caption = document.getElementById('caption');
  var message = document.getElementById('message');
  var sleepScreen = document.getElementById('sleep');
  var settings = window.createSettings();
  var media = [];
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
    view: showView,
    folder: showFolder,
    setting: function (name, value) {
      settings.set(name, value);
      if (name === 'videos') updateSlideshow();
      checkSleep();
    },
    next: function () {
      if (settings.values.view === 'photos') slideshow.next();
      else showView('photos');
    },
    sleep: function () {
      sleepUntilTapped = true;
      checkSleep();
    }
  });

  function showView(name) {
    settings.set('view', name);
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
    if (settings.values.view === 'photos') slideshow.start();
    else map.start();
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

  // Whatever someone picked, the frame ends up showing everything again.
  function resetWhenIdle() {
    var values = settings.values;
    var changed = values.view !== 'photos' || values.folder.length > 0;
    if (changed && values.resetMinutes && Date.now() - lastTouch >= values.resetMinutes * 60000) showFolder([]);
  }

  function showFolder(path) {
    settings.set('folder', path);
    updateSlideshow();
    showView('photos');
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
      // Logged out, for example after a password change: the page now shows the login.
      if (request.status === 401) location.reload();
      if (data) done(data);
    };
    request.send();
  }

  function refreshMedia() {
    getJson('/api/media', function (data) {
      media = data;
      updateSlideshow();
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
  document.getElementById('slides').addEventListener('click', slideshow.next);
  document.getElementById('menu-button').addEventListener('click', function () { menu.open(playable()); });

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
