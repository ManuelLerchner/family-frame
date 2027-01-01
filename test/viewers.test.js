import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countViewers } from '../src/viewers.js';

test('counts each device once and forgets those that stopped asking', () => {
  let time = 0;
  const viewers = countViewers({ now: () => time });
  assert.deepEqual(viewers.counts(), { family: 0, demo: 0 });
  viewers.seen('family', 'tablet');
  viewers.seen('family', 'phone');
  viewers.seen('demo', 'stranger');
  time = 100_000;
  viewers.seen('family', 'tablet');
  assert.deepEqual(viewers.counts(), { family: 2, demo: 1 });
  time = 200_000;
  assert.deepEqual(viewers.counts(), { family: 1, demo: 0 });
});
