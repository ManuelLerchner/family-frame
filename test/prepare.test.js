import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { prepare } from '../src/prepare.js';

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
