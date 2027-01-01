import { execFile } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import sharp from 'sharp';

const run = promisify(execFile);
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);
const MAX_VIDEO_SECONDS = 60;
// Every thread holds several 4K frames, and the Raspberry Pi is short of memory.
const THREADS = '2';

export const EXTENSION = { photo: '.jpg', video: '.mp4' };

const PHOTO_SIZE = { width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true };

// Writes `<output>.jpg` or `<output>.mp4` plus the blurred `<output>-bg.jpg`, and returns the size.
// Both outputs drop metadata, so GPS coordinates never reach the tablet.
export function prepare({ kind, input, output }) {
  return kind === 'video' ? prepareVideo(input, output) : preparePhoto(input, output);
}

async function preparePhoto(input, output) {
  const original = await readFile(input);
  const { width, height } = await (await open(original, input, output))
    .rotate()
    .resize(PHOTO_SIZE)
    .flatten({ background: '#fff' })
    .jpeg({ quality: 82 })
    .toFile(`${output}.jpg`);
  await writeBackdrop(`${output}.jpg`, output);
  return { width, height };
}

// sharp itself reads neither HEIC nor BMP.
async function open(original, input, output) {
  if (isHeic(original)) return decodeHeic(original);
  if (original.toString('latin1', 0, 2) === 'BM') {
    const converted = `${output}-bmp.png`;
    try {
      await ffmpeg('-f', 'bmp_pipe', '-i', input, '-frames:v', '1', '-update', '1', converted);
      return sharp(await readFile(converted));
    } finally {
      await rm(converted, { force: true });
    }
  }
  // Many Samsung photos only cause warnings, which sharp would refuse by default.
  return sharp(original, { failOn: 'error' });
}

// Takes seconds on a Raspberry Pi. In the main thread, the site would not answer until it is done.
function decodeHeic(buffer) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./heic-worker.js', import.meta.url), { workerData: buffer });
    worker.once('message', ({ data, width, height }) => resolve(sharp(data, { raw: { width, height, channels: 4 } })));
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('the HEIC decoder stopped')));
  });
}

// Phones record formats such as HEVC that old tablets cannot play, so every video becomes H.264.
async function prepareVideo(input, output) {
  const frame = `${output}-frame.jpg`;
  await ffmpeg('-threads', THREADS, '-i', input, '-t', String(MAX_VIDEO_SECONDS), '-map', '0:v:0', '-map_metadata', '-1',
    '-vf', "scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    '-fpsmax', '30', '-threads', THREADS, '-c:v', 'libx264', '-profile:v', 'main', '-preset', 'veryfast', '-crf', '23',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${output}.mp4`);
  await ffmpeg('-i', `${output}.mp4`, '-frames:v', '1', '-update', '1', frame);
  const { width, height } = await sharp(frame).metadata();
  await writeBackdrop(frame, output);
  await rm(frame);
  return { width, height };
}

// Writes `input` turned clockwise, with its backdrop, and returns the new size.
export async function turn({ input, output, quarters }) {
  const { width, height } = await sharp(input).rotate(quarters * 90).jpeg({ quality: 90 }).toFile(`${output}.jpg`);
  await writeBackdrop(`${output}.jpg`, output);
  return { width, height };
}

// Blurred here because CSS blur stutters on old tablets.
function writeBackdrop(input, output) {
  return sharp(input).resize(64, 64, { fit: 'inside' }).blur(3).jpeg({ quality: 70 }).toFile(`${output}-bg.jpg`);
}

// The colours of a 4x4 grid, one hex digit per channel. Pictures of one scene get similar digits.
export async function describeLook(backdrop) {
  const pixels = await sharp(backdrop).resize(4, 4, { fit: 'fill' }).toColourspace('srgb').removeAlpha().raw().toBuffer();
  return Array.from(pixels, (value) => (value >> 4).toString(16)).join('');
}

// Detected from content because phones and Drive sometimes mislabel HEIC files.
function isHeic(buffer) {
  return buffer.toString('latin1', 4, 8) === 'ftyp' && HEIC_BRANDS.has(buffer.toString('latin1', 8, 12));
}

async function ffmpeg(...args) {
  try {
    // Only local files: a crafted video must not make ffmpeg open network addresses.
    await run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-protocol_whitelist', 'file', ...args]);
  } catch (error) {
    throw new Error(error.code === 'ENOENT' ? 'videos need ffmpeg installed' : `ffmpeg: ${error.stderr || error.message}`);
  }
}
