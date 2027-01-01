import { execFile } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import heicConvert from 'heic-convert';
import sharp from 'sharp';

const run = promisify(execFile);
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);
const MAX_VIDEO_SECONDS = 60;
// Every thread holds several 4K frames, and the Raspberry Pi is short of memory.
const THREADS = '2';

export const EXTENSION = { photo: '.jpg', icon: '.jpg', video: '.mp4' };

const PHOTO_SIZE = { width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true };
const ICON_SIZE = { width: 128, height: 128, fit: 'cover', position: 'attention' };

// Writes `<output>.jpg` or `<output>.mp4` plus the blurred `<output>-bg.jpg`, and returns the size.
// Both outputs drop metadata, so GPS coordinates never reach the tablet.
export function prepare({ kind, input, output }) {
  return kind === 'video' ? prepareVideo(input, output) : preparePhoto(input, output, kind === 'icon' ? ICON_SIZE : PHOTO_SIZE);
}

async function preparePhoto(input, output, size) {
  const original = await readFile(input);
  const readable = isHeic(original)
    ? Buffer.from(await heicConvert({ buffer: original, format: 'JPEG', quality: 0.92 }))
    : original;
  const { width, height } = await sharp(readable)
    .rotate()
    .resize(size)
    .flatten({ background: '#fff' })
    .jpeg({ quality: 82 })
    .toFile(`${output}.jpg`);
  await writeBackdrop(`${output}.jpg`, output);
  return { width, height };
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

// Blurred here because CSS blur stutters on old tablets.
function writeBackdrop(input, output) {
  return sharp(input).resize(64, 64, { fit: 'inside' }).blur(3).jpeg({ quality: 70 }).toFile(`${output}-bg.jpg`);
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
