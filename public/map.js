// ES5 on purpose: the tablet's browser engine may be very old.
// Shows 24-hour trails, alternating between everyone and one random person.
// Touching the map pauses that tour. hooks: { onCaption(text), onTouch(pauseSeconds) }
window.createMap = function (container, settings, hooks) {
  var PAUSE_SECONDS = 60;
  var TRAIL_STEPS = 6;
  var CLOSE_ZOOM = 15;
  var PIN_WIDTH = 150;
  var PIN_HEIGHT = 48;
  var map = null;
  var layers = null;
  var people = [];
  var focus = null;
  var upcoming = [];
  var timer = null;
  var running = false;

  function createLeaflet() {
    // Without double-click zoom, since the first of the two taps already goes back to everyone.
    map = L.map(container, { zoomControl: false, doubleClickZoom: false, boxZoom: false });
    L.control.zoom({ position: 'topright' }).addTo(map);
    // Leaflet reports only real taps here, not the end of a drag.
    map.on('click', function () { if (focus) select(focus); });
    ['mousedown', 'touchstart', 'wheel'].forEach(function (type) {
      container.addEventListener(type, pause, { passive: true });
    });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
    }).addTo(map);
    layers = L.layerGroup().addTo(map);
    // Which pins overlap depends on the zoom level.
    map.on('zoomend', function () { if (running) draw(); });
  }

  function last(person) { return person.track[person.track.length - 1]; }
  function latLng(point) { return [point[0], point[1]]; }

  function personNamed(name) {
    return people.filter(function (person) { return person.name === name; })[0] || null;
  }

  function draw() {
    layers.clearLayers();
    var shown = focus ? [personNamed(focus)] : people;
    shown.forEach(drawTrail);
    var placed = [];
    shown.forEach(function (person) {
      var point = last(person);
      var pixel = map.latLngToLayerPoint(latLng(point));
      var lift = freeLift(pixel, placed);
      placed.push({ x: pixel.x, y: pixel.y - lift });
      var pin = document.createElement('div');
      pin.className = 'pin';
      pin.style.backgroundColor = person.color;
      if (person.icon) {
        var icon = document.createElement('img');
        icon.src = person.icon;
        icon.alt = '';
        pin.className += ' with-icon';
        pin.appendChild(icon);
      }
      var label = document.createElement('div');
      label.textContent = person.name;
      var received = document.createElement('small');
      received.textContent = age(point[2]);
      label.appendChild(received);
      pin.appendChild(label);
      L.marker(latLng(point), {
        icon: L.divIcon({ html: pin, className: '', iconSize: null, iconAnchor: [22, 22 + lift] }),
        title: person.name
      }).on('click', function () { select(person.name); }).addTo(layers);
    });
  }

  // How far a pin must move up so that it hides no other pin.
  function freeLift(pixel, placed) {
    var lift = 0;
    function hides(other) {
      return Math.abs(other.x - pixel.x) < PIN_WIDTH && Math.abs(other.y - (pixel.y - lift)) < PIN_HEIGHT;
    }
    while (placed.some(hides)) lift += PIN_HEIGHT;
    return lift;
  }

  // Older parts are fainter, which shows the direction of travel.
  function drawTrail(person) {
    var end = last(person)[2];
    for (var step = 0; step < TRAIL_STEPS; step++) {
      var from = end - 86400 * (1 - step / TRAIL_STEPS);
      var until = end - 86400 * (1 - (step + 1) / TRAIL_STEPS);
      var points = person.track.filter(function (point, index) {
        // Includes one point past the end so neighbouring steps connect.
        var before = index ? person.track[index - 1][2] : -Infinity;
        return point[2] >= from && before < until;
      });
      if (points.length > 1) {
        L.polyline(points.map(latLng), {
          color: person.color, weight: 6, opacity: 0.25 + 0.7 * step / (TRAIL_STEPS - 1), lineCap: 'butt', interactive: false
        }).addTo(layers);
      }
    }
  }

  function move(animate) {
    var person = personNamed(focus);
    var visible = person ? [person] : people;
    var points = [];
    visible.forEach(function (one) {
      points = points.concat(one.track.map(latLng));
    });
    var bounds = L.latLngBounds(points);
    var options = { padding: [70, 70], maxZoom: CLOSE_ZOOM, duration: 3 };
    if (animate) map.flyToBounds(bounds, options);
    else map.fitBounds(bounds, { padding: [70, 70], maxZoom: CLOSE_ZOOM, animate: false });
    hooks.onCaption(person ? person.name + ' · last 24 hours' : 'Everyone · last 24 hours');
  }

  function age(time) {
    var minutes = Math.round((Date.now() / 1000 - time) / 60);
    if (minutes < 2) return 'just now';
    return minutes < 90 ? minutes + ' min ago' : Math.round(minutes / 60) + ' h ago';
  }

  function continueIn(seconds) {
    clearTimeout(timer);
    timer = setTimeout(step, seconds * 1000);
  }

  function pause() {
    if (!running) return;
    map.stop();
    continueIn(PAUSE_SECONDS);
    hooks.onTouch(PAUSE_SECONDS);
  }

  // A second tap on the same person goes back to everyone.
  function select(name) {
    focus = focus === name ? null : name;
    draw();
    move(true);
  }

  function step() {
    continueIn(settings.values.mapMoveSeconds);
    if (!people.length) return;
    if (focus) {
      focus = null;
    } else {
      if (!upcoming.length) {
        upcoming = people.map(function (person) { return person.name; })
          .sort(function () { return Math.random() - 0.5; });
      }
      focus = upcoming.pop();
      if (!personNamed(focus)) focus = null;
    }
    draw();
    move(true);
  }

  function begin() {
    focus = null;
    if (!people.length) {
      layers.clearLayers();
      // The smallest zoom at which the world fills the screen from top to bottom.
      map.setView([20, 10], Math.max(1, Math.ceil(Math.log(container.clientHeight / 256) / Math.LN2)), { animate: false });
      hooks.onCaption('No locations yet');
      return;
    }
    move(false);
    draw();
    continueIn(settings.values.mapMoveSeconds);
  }

  return {
    hasPeople: function () { return people.length > 0; },
    update: function (data) {
      var wasEmpty = !people.length;
      people = data.filter(function (person) { return person.track.length; });
      if (!running) return;
      if (focus && !personNamed(focus)) focus = null;
      if (wasEmpty !== !people.length) begin();
      else draw();
    },
    start: function () {
      if (!map) createLeaflet();
      map.invalidateSize();
      running = true;
      begin();
    },
    stop: function () {
      running = false;
      clearTimeout(timer);
      if (map) map.stop();
    }
  };
};
