// ES5 on purpose: the tablet's browser engine may be very old.
window.ago = function (seconds) {
  var minutes = Math.round(seconds / 60);
  if (minutes < 2) return 'just now';
  return minutes < 90 ? minutes + ' min ago' : Math.round(minutes / 60) + ' h ago';
};
