// ES5 on purpose: the tablet's browser engine may be very old.
(function () {
  var WAKE_MS = 5 * 60 * 1000;
  var LONG_PRESS_MS = 600;
  var REPORT_MS = 60 * 1000;
  var LONG_PRESS_SLACK = 12;
  var SHOWN_KEY = 'family-frame-shown';
  var caption = document.getElementById('caption');
  var message = document.getElementById('message');
  var sleepScreen = document.getElementById('sleep');
  var settings = window.createSettings();
  var media = [];
  var totals = null;
  var demo = true;
  var version = null;
  var syncTimer = null;
  var lastReport = 0;
  var asleep = false;
  var sleepUntilTapped = false;
  var awakeUntil = 0;
  var lastTouch = Date.now();

  var order = window.createOrder({
    load: function () {
      try { return localStorage.getItem(SHOWN_KEY); } catch (ignored) { return null; }
    },
    save: function (text) {
      try { localStorage.setItem(SHOWN_KEY, text); } catch (ignored) { /* forgotten on reload */ }
    }
  }, Math.random);
  var slideshow = window.createSlideshow(document.getElementById('slides'), settings, order, {
    onSlide: function (text) { write(text, ''); },
    // Until the first answer arrives, nobody knows whether there are photos.
    onEmpty: function () { write('', version ? 'No photos yet' : 'Loading…'); },
    onFailure: function (item, reason) { report({ kind: item.kind, url: item.url, reason: reason }); }
  });
  var menu = window.createMenu(settings, {
    folder: show,
    setting: function (name, value) {
      settings.set(name, value);
      if (name === 'videos') updateSlideshow();
      checkSleep();
    },
    sync: function () {
      menu.syncing();
      var request = new XMLHttpRequest();
      request.open('POST', '/api/sync');
      request.onloadend = refreshMedia;
      request.send();
    },
    turn: function (item) {
      var request = new XMLHttpRequest();
      request.open('POST', '/api/turn');
      request.onload = function () {
        if (request.status === 200) refreshMedia(function () { slideshow.show(item.id); });
      };
      request.send(JSON.stringify(item.id));
    },
    sleep: function () {
      sleepUntilTapped = true;
      checkSleep();
    }
  });

  function show(folder) {
    settings.set('folder', folder);
    sendFocus();
    updateSlideshow();
    restart();
  }

  function report(problem) {
    if (demo || Date.now() - lastReport < REPORT_MS) return;
    lastReport = Date.now();
    var request = new XMLHttpRequest();
    request.open('POST', '/api/problem');
    request.send(JSON.stringify(problem));
  }

  // The server holds only part of a large folder and fetches more of the one being watched.
  function sendFocus() {
    if (demo) return;
    var request = new XMLHttpRequest();
    request.open('POST', '/api/focus');
    request.send(JSON.stringify(settings.values.folder));
  }

  function write(captionText, messageText) {
    caption.textContent = captionText;
    message.textContent = messageText;
  }

  function restart() {
    slideshow.stop();
    if (!asleep) slideshow.start();
  }

  function checkSleep() {
    var now = new Date();
    // Someone changing the hours at night must be able to finish.
    var next = sleepUntilTapped || (settings.asleepAt(now) && now.getTime() > awakeUntil && !menu.isOpen());
    if (next === asleep) return;
    asleep = next;
    sleepScreen.className = asleep ? 'on' : '';
    if (asleep) menu.close();
    restart();
  }

  // Whatever folder someone picked, the frame ends up showing everything again.
  function resetWhenIdle() {
    var values = settings.values;
    if (values.folder.length && values.resetMinutes && Date.now() - lastTouch >= values.resetMinutes * 60000) show([]);
  }

  function openMenu() {
    var item = slideshow.current();
    menu.open(playable(), totals, !demo && item && item.kind === 'photo' ? item : null);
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
    slideshow.setItems(chosen.length ? chosen : all, JSON.stringify([chosen.length ? settings.values.folder : [], settings.values.videos]));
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

  function refreshMedia(done) {
    getJson('/api/media', function (data) {
      if (version && version !== data.version) location.reload();
      var first = !version;
      version = data.version;
      media = data.items;
      totals = data.totals;
      demo = data.demo;
      document.getElementById('demo').hidden = !data.demo;
      document.getElementById('log-in').hidden = !data.canLogIn;
      menu.showSource(data);
      updateSlideshow();
      if (typeof done === 'function') done();
      // Replaces the loading message.
      if (first && !media.length) restart();
      // Follows a sync closely, so new photos and the status appear as they come.
      clearTimeout(syncTimer);
      if (data.sync.running) syncTimer = setTimeout(refreshMedia, 5000);
    });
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
  onLongPress(document.getElementById('slides'), openMenu);

  window.addEventListener('error', function (event) {
    report({ kind: 'script', reason: event.message + ' (' + String(event.filename).split('/').pop() + ':' + event.lineno + ')' });
  });

  setInterval(refreshMedia, 30000);
  setInterval(function () {
    checkSleep();
    resetWhenIdle();
  }, 10000);
  refreshMedia();
  checkSleep();
  restart();
})();
