import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { describeLook, prepare, turn } from '../src/prepare.js';

test('iPhone photos become JPEGs, and a broken one only fails itself', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'family-frame-'));
  t.after(() => rm(directory, { recursive: true }));
  const output = path.join(directory, 'photo');
  const input = path.join(import.meta.dirname, 'fixtures/red.heic');
  assert.deepEqual(await prepare({ kind: 'photo', input, output }), { width: 96, height: 64 });
  const { format } = await sharp(`${output}.jpg`).metadata();
  const [red, green, blue] = (await sharp(`${output}.jpg`).stats()).channels.map(({ mean }) => mean);
  assert.equal(format, 'jpeg');
  assert.ok(red > 170 && green < 80 && blue < 80);

  const broken = path.join(directory, 'broken.heic');
  await writeFile(broken, '\0\0\0\x18ftypheic broken');
  await assert.rejects(prepare({ kind: 'photo', input: broken, output }));
});

// 24 bits per pixel, blue first, each row padded to 4 bytes.
function bitmap(width, height, [red, green, blue]) {
  const row = Math.ceil((width * 3) / 4) * 4;
  const file = Buffer.alloc(54 + row * height);
  file.write('BM');
  file.writeUInt32LE(file.length, 2);
  file.writeUInt32LE(54, 10);
  file.writeUInt32LE(40, 14);
  file.writeInt32LE(width, 18);
  file.writeInt32LE(height, 22);
  file.writeUInt16LE(1, 26);
  file.writeUInt16LE(24, 28);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) file.set([blue, green, red], 54 + y * row + x * 3);
  }
  return file;
}

test('BMP pictures become JPEGs and leave nothing else behind', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'family-frame-'));
  t.after(() => rm(directory, { recursive: true }));
  const input = path.join(directory, 'input.download');
  await writeFile(input, bitmap(50, 30, [200, 50, 50]));
  assert.deepEqual(await prepare({ kind: 'photo', input, output: path.join(directory, 'photo') }), { width: 50, height: 30 });
  const [red, green, blue] = (await sharp(path.join(directory, 'photo.jpg')).stats()).channels.map(({ mean }) => mean);
  assert.ok(red > 180 && green < 70 && blue < 70);
  assert.deepEqual((await readdir(directory)).sort(), ['input.download', 'photo-bg.jpg', 'photo.jpg']);
});

test('the look tells colours and their places apart', async () => {
  const picture = (left, right) => sharp({ create: { width: 64, height: 48, channels: 3, background: left } })
    .composite([{ input: { create: { width: 32, height: 48, channels: 3, background: right } }, left: 32, top: 0 }]).png().toBuffer();
  const look = await describeLook(await picture('#f00', '#00f'));
  assert.match(look, /^[0-9a-f]{48}$/);
  assert.equal(look.slice(0, 3), 'f00');
  assert.equal(look.slice(9, 12), '00f');
  assert.equal((await describeLook(await sharp({ create: { width: 8, height: 8, channels: 3, background: '#888' } }).greyscale().png().toBuffer())).length, 48);
});

test('turns clockwise', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'family-frame-'));
  t.after(() => rm(directory, { recursive: true }));
  const input = path.join(directory, 'input.png');
  await sharp({ create: { width: 64, height: 32, channels: 3, background: '#f00' } })
    .composite([{ input: { create: { width: 32, height: 32, channels: 3, background: '#00f' } }, left: 32, top: 0 }]).toFile(input);
  const output = path.join(directory, 'turned');
  assert.deepEqual(await turn({ input, output, quarters: 1 }), { width: 32, height: 64 });
  const top = await sharp(`${output}.jpg`).extract({ left: 0, top: 0, width: 32, height: 20 }).toBuffer();
  const [red, , blue] = (await sharp(top).stats()).channels;
  assert.ok(red.mean > 200 && blue.mean < 50);
  assert.ok((await readdir(directory)).includes('turned-bg.jpg'));
});
