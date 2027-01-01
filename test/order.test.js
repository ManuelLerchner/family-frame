import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const window = {};
vm.runInNewContext(readFileSync(new URL('../public/order.js', import.meta.url), 'utf8'), { window });

// Repeatable, so a failure can be reproduced.
function seeded(seed) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function memory(text = null) {
  return { text, load() { return this.text; }, save(value) { this.text = value; } };
}

const pictures = (folder, count, extra = () => ({})) => Array.from({ length: count }, (_, index) => ({
  url: `/media/${(folder + String(index).padStart(6, '0')).padEnd(32, '0')}.jpg`, folders: [folder], taken: null, look: null, ...extra(index),
}));

function play(order, count) {
  return Array.from({ length: count }, () => {
    const item = order.next();
    order.shown(item);
    return item;
  });
}

function start(items, { storage = memory(), seed = 1 } = {}) {
  const order = window.createOrder(storage, seeded(seed));
  order.setItems(items);
  return order;
}

test('a folder with four times the pictures gets twice the slides', () => {
  const slides = play(start([...pictures('a', 1600), ...pictures('b', 400)]), 900);
  const share = slides.filter(({ folders }) => folders[0] === 'a').length / slides.length;
  assert.ok(Math.abs(share - 2 / 3) < 0.03, `share ${share}`);
});

test('shows a whole folder before repeating any of it', () => {
  const slides = play(start(pictures('a', 200)), 200);
  assert.equal(new Set(slides).size, 200);
});

test('even pictures of a tiny folder wait for 300 others', () => {
  const slides = play(start([...pictures('a', 900), ...pictures('b', 2)]), 3000);
  const last = new Map();
  slides.forEach((item, index) => {
    if (last.has(item)) assert.ok(index - last.get(item) > 300, `back after ${index - last.get(item)}`);
    last.set(item, index);
  });
  assert.ok(last.size === 902);
});

test('continues after a reload', () => {
  const storage = memory();
  const items = pictures('a', 100);
  const before = play(start(items, { storage }), 50);
  const after = play(start(items, { storage, seed: 2 }), 50);
  assert.equal(new Set([...before, ...after]).size, 100);
});

test('keeps pictures of one moment or one look apart', () => {
  const series = pictures('a', 300, (index) => (index < 4
    ? { taken: `2026:05:01 10:00:0${index}` }
    : { look: index < 8 ? 'f'.repeat(48) : null }));
  const slides = play(start(series), 200);
  for (const member of [(index) => index < 4, (index) => index >= 4 && index < 8]) {
    const positions = slides.flatMap((item, position) => (member(series.indexOf(item)) ? [position] : []));
    positions.slice(1).forEach((position, index) => assert.ok(position - positions[index] > 50, positions.join()));
  }
});

test('works with one picture and with none', () => {
  const [only] = pictures('a', 1);
  assert.deepEqual(play(start([only]), 3), [only, only, only]);
  assert.equal(start([]).next(), null);
});
