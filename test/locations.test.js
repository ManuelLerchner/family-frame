import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoLocations } from '../src/locations.js';

test('tracks cover 24 hours without jumps, at any time of day', async () => {
  for (let hour = 0; hour < 24; hour += 1) {
    const time = new Date(2027, 0, 5, hour, 20).getTime();
    const people = await demoLocations({ now: () => time }).current();
    for (const { name, track } of people) {
      assert.equal(track.at(-1)[2], time / 1000);
      assert.equal(track[0][2], time / 1000 - 86400);
      for (let i = 1; i < track.length; i += 1) {
        const jump = Math.hypot(track[i][0] - track[i - 1][0], track[i][1] - track[i - 1][1]);
        assert.ok(jump < 0.06, `${name} jumps ${jump} at ${hour}h`);
      }
    }
  }
});
