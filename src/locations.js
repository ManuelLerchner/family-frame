// A location source has current() -> [{ name, color, track }].
// track holds the last 24 hours as [lat, lon, unixSeconds], oldest first; its last entry is the
// current position. OwnTracks reports the same three values as lat, lon and tst.
const HOUR = 3600;
const DAY = 24 * HOUR;
const SAMPLE_SECONDS = 300;
const TRAVEL_HOURS = 0.75;

// Made-up family in Berlin. Stops are [startHour, lat, lon].
const HOME = [52.5405, 13.4127];
const DEMO_PEOPLE = [
  { name: 'Mum', color: '#b5483a', stops: [[8, 52.5096, 13.3759], [16, 52.5027, 13.3412], [18, ...HOME]] },
  { name: 'Dad', color: '#3c6e8f', stops: [[7, 52.4312, 13.5328], [12, 52.4570, 13.5260], [14, 52.4312, 13.5328], [18, ...HOME]] },
  { name: 'Anna', color: '#4f7d4a', stops: [[7.5, 52.5251, 13.3694], [14, 52.4990, 13.4180], [19, ...HOME]] },
  { name: 'Ben', color: '#8a5a9e', stops: [[9, 54.4170, 13.4330], [13, 54.5730, 13.6620], [17, 54.4010, 13.6110]] },
];

export function demoLocations({ now = Date.now } = {}) {
  return {
    async current() {
      const time = Math.floor(now() / 1000);
      return DEMO_PEOPLE.map(({ name, color, stops }) => {
        const track = [];
        for (let at = time - DAY; at < time; at += SAMPLE_SECONDS) track.push(positionAt(stops, at));
        track.push(positionAt(stops, time));
        return { name, color, track };
      });
    },
  };
}

function positionAt(stops, time) {
  const date = new Date(time * 1000);
  const hour = date.getHours() + date.getMinutes() / 60 + date.getSeconds() / HOUR;
  const index = stops.findLastIndex(([start]) => start <= hour);
  const [start, lat, lon] = stops.at(index);
  const [, fromLat, fromLon] = stops.at((index < 0 ? stops.length - 1 : index) - 1);
  const progress = Math.min(1, ((hour - start + 24) % 24) / TRAVEL_HOURS);
  const bend = Math.sin(progress * Math.PI) * 0.15;
  return [
    fromLat + (lat - fromLat) * progress + (lon - fromLon) * bend,
    fromLon + (lon - fromLon) * progress - (lat - fromLat) * bend,
    time,
  ];
}
