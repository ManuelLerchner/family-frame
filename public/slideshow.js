// ES5 on purpose: the tablet's browser engine may be very old.
// hooks: { onSlide(captionText), hasMap(), onMap(), onEmpty() }
window.createSlideshow = function (container, settings, hooks) {
  var FADE_MS = 1800;
  var HISTORY = 50;
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];
  var items = [];
  var queue = [];
  // Most recent last, including what is on screen.
  var shown = [];
  var sinceMap = 0;
  var running = false;
  var timer = null;
  // Invalidates loads that finish after the show has moved on.
  var turn = 0;

  function shuffled(list) {
    var result = list.slice();
    for (var i = result.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var swap = result[i]; result[i] = result[j]; result[j] = swap;
    }
    return result;
  }

  function schedule(seconds) {
    clearTimeout(timer);
    timer = setTimeout(next, seconds * 1000);
  }

  function next() {
    clearTimeout(timer);
    turn += 1;
    if (!running) return;
    if (!items.length) {
      removeSlides(slidesNow());
      hooks.onEmpty();
      return;
    }
    if (settings.values.view === 'mixed' && sinceMap >= settings.values.mapEvery && hooks.hasMap()) {
      sinceMap = 0;
      pauseVideos();
      hooks.onMap();
      schedule(settings.values.mapStaySeconds);
      return;
    }
    if (!queue.length) {
      queue = shuffled(items);
      if (shown.length && queue[0].url === shown[shown.length - 1].url) queue.push(queue.shift());
    }
    load(queue.shift(), turn);
  }

  function back() {
    if (!running || shown.length < 2) return;
    turn += 1;
    queue.unshift(shown.pop());
    load(shown.pop(), turn);
  }

  function load(item, startedTurn) {
    shown.push(item);
    if (shown.length > HISTORY) shown.shift();
    var video = item.kind === 'video';
    var media = document.createElement(video ? 'video' : 'img');
    var settled = false;
    function current() { return running && startedTurn === turn; }
    function ready() {
      if (settled || !current()) return;
      settled = true;
      mount(item, media);
      if (video) {
        var playing = media.play();
        if (playing && playing.catch) playing.catch(function () { /* the timer below moves on */ });
        // Backstop for stalled videos; normally 'ended' comes first.
        schedule((media.duration || 60) + 5);
      } else {
        schedule(settings.values.photoSeconds);
      }
    }
    function failed() { if (current()) schedule(2); }

    if (video) {
      // Browsers only start videos by themselves when they are muted.
      media.muted = true;
      media.setAttribute('muted', '');
      media.setAttribute('playsinline', '');
      media.preload = 'auto';
      media.addEventListener('canplay', ready);
      media.addEventListener('ended', function () { if (current()) next(); });
    } else {
      media.addEventListener('load', ready);
    }
    media.addEventListener('error', failed);
    // Replaced by the real schedule in ready().
    schedule(30);
    media.src = item.url;
  }

  function mount(item, media) {
    var slide = document.createElement('div');
    slide.className = 'slide';
    var backdrop = document.createElement('div');
    backdrop.className = 'backdrop';
    backdrop.style.backgroundImage = 'url(' + item.backdrop + ')';
    var ratio = (item.width / item.height) / (window.innerWidth / window.innerHeight);
    // Crop only when little is lost; otherwise show everything on the backdrop.
    media.className = 'media' + (ratio > 0.75 && ratio < 1.35 ? ' fill' : '');
    if (item.kind === 'photo') {
      media.className += ' drift drift-' + Math.floor(Math.random() * 4);
      media.style.animationDuration = settings.values.photoSeconds + FADE_MS / 1000 + 's';
    }
    slide.appendChild(backdrop);
    slide.appendChild(media);
    var previous = slidesNow();
    container.appendChild(slide);
    slide.offsetWidth; // Forces layout so the fade starts from transparent.
    slide.className = 'slide visible';
    setTimeout(function () { removeSlides(previous); }, FADE_MS);
    sinceMap += 1;
    hooks.onSlide([item.folders.join(' › '), monthOf(item.taken)].filter(Boolean).join(' · '));
  }

  function slidesNow() { return Array.prototype.slice.call(container.children); }

  function removeSlides(slides) {
    slides.forEach(function (slide) { if (slide.parentNode) container.removeChild(slide); });
  }

  function pauseVideos() {
    Array.prototype.forEach.call(container.querySelectorAll('video'), function (video) { video.pause(); });
  }

  function monthOf(taken) {
    var match = /^(\d{4}):(\d{2})/.exec(taken || '');
    return match && MONTHS[match[2] - 1] ? MONTHS[match[2] - 1] + ' ' + match[1] : '';
  }

  return {
    next: next,
    back: back,
    // Keeps what is on screen for longer.
    wait: function (seconds) { if (running) schedule(seconds); },
    setItems: function (list) {
      var known = {};
      var wanted = {};
      var wasEmpty = !items.length;
      items.forEach(function (item) { known[item.url] = true; });
      list.forEach(function (item) { wanted[item.url] = true; });
      var fresh = list.filter(function (item) { return !known[item.url]; });
      // New uploads go first, so the family sees them soon after sharing.
      queue = shuffled(fresh).concat(queue.filter(function (item) { return wanted[item.url]; }));
      shown = shown.filter(function (item) { return wanted[item.url]; });
      items = list;
      if (running && wasEmpty && items.length) next();
    },
    start: function () {
      running = true;
      next();
    },
    stop: function () {
      running = false;
      turn += 1;
      clearTimeout(timer);
      pauseVideos();
    }
  };
};
