// ES5 on purpose: the tablet's browser engine may be very old.
// Stored on the tablet, not the server: the site has no login, so nobody else can change them.
window.createSettings = function () {
  var KEY = 'family-frame';
  var hours = [];
  for (var h = 0; h < 24; h++) hours.push([h, (h < 10 ? '0' : '') + h + ':00']);
  var yesNo = [[1, 'On'], [0, 'Off']];

  // The first entry of `options` is not the default; `initial` is.
  var fields = [
    { name: 'photoSeconds', label: 'Time per photo', initial: 12, options: [[6, '6 s'], [12, '12 s'], [20, '20 s'], [30, '30 s'], [60, '1 min'], [300, '5 min']] },
    { name: 'videos', label: 'Videos', initial: 1, options: yesNo },
    { name: 'mapEvery', label: 'Map between photos', initial: 10, options: [[0, 'Never'], [5, 'Every 5'], [10, 'Every 10'], [20, 'Every 20'], [50, 'Every 50']] },
    { name: 'mapStaySeconds', label: 'Map stays for', initial: 30, options: [[15, '15 s'], [30, '30 s'], [60, '1 min']] },
    { name: 'mapMoveSeconds', label: 'Map moves every', initial: 12, options: [[8, '8 s'], [12, '12 s'], [20, '20 s'], [40, '40 s']] },
    { name: 'resetMinutes', label: 'Back to all photos after', initial: 15, options: [[0, 'Never'], [5, '5 min'], [15, '15 min'], [30, '30 min'], [60, '1 hour']] },
    { name: 'sleep', label: 'Sleep at night', initial: 0, options: yesNo },
    { name: 'sleepFrom', label: 'Sleep from', initial: 22, options: hours },
    { name: 'sleepUntil', label: 'Wake up at', initial: 7, options: hours }
  ];

  var values = { view: 'photos', folder: [] };
  fields.forEach(function (field) { values[field.name] = field.initial; });
  try {
    var saved = JSON.parse(localStorage.getItem(KEY)) || {};
    fields.forEach(function (field) {
      var valid = field.options.some(function (option) { return option[0] === saved[field.name]; });
      if (valid) values[field.name] = saved[field.name];
    });
    if (['photos', 'map'].indexOf(saved.view) >= 0) values.view = saved.view;
    if (Array.isArray(saved.folder)) values.folder = saved.folder;
  } catch (ignored) { /* unreadable or blocked storage: keep the defaults */ }

  return {
    fields: fields,
    values: values,
    set: function (name, value) {
      values[name] = value;
      try { localStorage.setItem(KEY, JSON.stringify(values)); } catch (ignored) { /* lasts until reload */ }
    },
    asleepAt: function (date) {
      if (!values.sleep) return false;
      var hour = date.getHours();
      var from = values.sleepFrom;
      var until = values.sleepUntil;
      return from < until ? hour >= from && hour < until : from !== until && (hour >= from || hour < until);
    }
  };
};
