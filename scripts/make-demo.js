// Draws the demo pictures, so the repo needs no photos of real people or places. Needs ffmpeg.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

const directory = path.join(import.meta.dirname, '../demo');

function randomFrom(seed) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

function ridge(w, h, base, height, random) {
  const waves = [1, 2.3, 5.1, 11].map((frequency, i) => [frequency, random() * 6.28, 1 / (i * 1.6 + 1)]);
  let d = `M0 ${h}`;
  for (let i = 0; i <= 160; i += 1) {
    const x = i / 160;
    const y = waves.reduce((sum, [f, phase, weight]) => sum + Math.sin(x * f * 6.28 + phase) * weight, 0) / 2;
    d += `L${(x * w).toFixed(1)} ${(h * (base - y * height)).toFixed(1)}`;
  }
  return `${d}L${w} ${h}Z`;
}

function trees(w, h, color, random) {
  return Array.from({ length: 46 }, () => {
    const x = random() * w;
    const size = h * (0.07 + random() * 0.1);
    const y = h * (0.9 + random() * 0.12);
    return [0, 1, 2].map((i) => {
      const top = y - size + i * size * 0.24;
      const half = size * (0.14 + i * 0.07);
      return `<path d="M${x} ${top}L${x + half} ${top + size * 0.42}H${x - half}Z" fill="${color}"/>`;
    }).join('');
  }).join('');
}

// `shift` moves the glints on the water, for the video.
function scene({ w = 1600, h = 1000, seed, sky, sun, layers, stars = 0, water, forest, sunX = 0.68, sunY = 0.32, shift = 0 }) {
  const random = randomFrom(seed);
  const gradient = (id, colors) => `<linearGradient id="${id}" x2="0" y2="1">${colors
    .map((color, i) => `<stop offset="${i / (colors.length - 1)}" stop-color="${color}"/>`).join('')}</linearGradient>`;
  const dots = Array.from({ length: stars }, () => `<circle cx="${random() * w}" cy="${random() * h * 0.6}"
    r="${0.6 + random() * 2}" fill="#fff" opacity="${0.3 + random() * 0.7}"/>`).join('');
  const hills = layers.map((color, i) => `<path d="${ridge(w, h, 0.56 + i * 0.1, 0.13 - i * 0.02, random)}" fill="${color}"/>`).join('');
  const glints = Array.from({ length: water ? 60 : 0 }, () => {
    const y = 0.74 + random() * 0.25;
    const x = (random() + shift * (0.2 + y * 0.3)) % 1;
    return `<rect x="${x * w}" y="${y * h}" width="${w * (0.02 + random() * 0.08)}" height="${h * 0.004}" rx="2"
      fill="${sun}" opacity="${0.15 + random() * 0.4}"/>`;
  }).join('');
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <defs>${gradient('sky', sky)}${water ? gradient('water', water) : ''}
      <radialGradient id="glow"><stop offset="0" stop-color="${sun}" stop-opacity=".75"/><stop offset="1" stop-color="${sun}" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="${w}" height="${h}" fill="url(#sky)"/>${dots}
    <circle cx="${w * sunX}" cy="${h * sunY}" r="${h * 0.34}" fill="url(#glow)"/>
    <circle cx="${w * sunX}" cy="${h * sunY}" r="${h * 0.065}" fill="${sun}"/>
    ${hills}${water ? `<rect y="${h * 0.73}" width="${w}" height="${h * 0.27}" fill="url(#water)"/>` : ''}${glints}
    ${forest ? trees(w, h, forest, random) : ''}</svg>`);
}

const portrait = { w: 1000, h: 1500 };
const beach = { seed: 77, sky: ['#3b4a7a', '#e0798a', '#ffd08a'], sun: '#fff0c2', layers: ['#9a5b7d', '#6f446f'], water: ['#d98a86', '#4a4273'] };
const photos = {
  'Holiday/Mountains': { seed: 11, sky: ['#6fa9d6', '#cfe6ee', '#fbe9cf'], sun: '#fffbe6', layers: ['#a9bfd0', '#7395a8', '#47707a', '#2c4f4f'], forest: '#1d3a38' },
  'Holiday/Lake': { seed: 23, sky: ['#f7b98b', '#fbd9ae', '#fdf0d5'], sun: '#fffdf0', layers: ['#c99a9a', '#86697f'], water: ['#e8b79c', '#6a5a78'] },
  'Holiday/Valley': { ...portrait, seed: 31, sky: ['#8cc2c9', '#d9ecd3', '#fdf3c9'], sun: '#fffce0', layers: ['#9fc2a2', '#6b9c7c', '#3f7358', '#26513f'], forest: '#173a2c' },
  'Holiday/Beach/Sunset': beach,
  'Holiday/Beach/Evening': { ...beach, seed: 58, sky: ['#1f2a56', '#7a4f86', '#f29e7e'], sunX: 0.3, sunY: 0.45 },
  'Grandparents/Autumn': { seed: 43, sky: ['#e9c58f', '#f6e0b5', '#fdf3dc'], sun: '#fffaf0', layers: ['#d79a5b', '#b96a3c', '#8a452c'], forest: '#5b2b20' },
  'Grandparents/Starry night': { seed: 67, sky: ['#0a1030', '#1c2b5a', '#4a4f86'], sun: '#f4efd6', layers: ['#2a3462', '#1b2347', '#10162f'], stars: 240, forest: '#080c1d', sunY: 0.22 },
  Desert: { ...portrait, seed: 91, sky: ['#f0a868', '#f8cf97', '#fdeacb'], sun: '#fff6dc', layers: ['#dd9a63', '#c5774a', '#9c5237', '#713629'] },
  Winter: { seed: 101, sky: ['#9db8d8', '#d5e2ef', '#f7f2ee'], sun: '#ffffff', layers: ['#c9d8e8', '#e1eaf3', '#f5f8fb'], forest: '#3c5566' },
};
const people = { Mum: ['#f2b8a0', '#6b3a2a'], Dad: ['#e8b78f', '#3a2d28'], Anna: ['#f6cfa8', '#d99a3d'], Ben: ['#d9a07a', '#2b211e'] };

await rm(directory, { recursive: true, force: true });
for (const [name, options] of Object.entries(photos)) {
  const file = path.join(directory, `${name}.jpg`);
  await mkdir(path.dirname(file), { recursive: true });
  await sharp(scene(options)).jpeg({ quality: 92 }).toFile(file);
}

await mkdir(path.join(directory, 'Icons'));
for (const [name, [skin, hair]] of Object.entries(people)) {
  const face = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#f3e6c4"/>
    <circle cx="100" cy="92" r="72" fill="${hair}"/><circle cx="100" cy="112" r="58" fill="${skin}"/>
    <circle cx="79" cy="106" r="7"/><circle cx="121" cy="106" r="7"/>
    <path d="M76 134Q100 158 124 134" fill="none" stroke="#000" stroke-width="6" stroke-linecap="round"/></svg>`;
  await sharp(Buffer.from(face)).png({ palette: true }).toFile(path.join(directory, `Icons/${name}.png`));
}

const frames = await mkdtemp(path.join(tmpdir(), 'family-frame-'));
const FRAME_COUNT = 96;
for (let i = 0; i < FRAME_COUNT; i += 1) {
  const shift = i / FRAME_COUNT;
  const svg = scene({ ...beach, w: 1280, h: 720, shift, sunY: 0.25 + shift * 0.25 });
  await writeFile(path.join(frames, `${String(i).padStart(3, '0')}.png`), await sharp(svg).png().toBuffer());
}
execFileSync('ffmpeg', ['-v', 'error', '-framerate', '12', '-i', path.join(frames, '%03d.png'),
  '-c:v', 'libx264', '-crf', '26', '-pix_fmt', 'yuv420p', path.join(directory, 'Holiday/Beach/Waves.mp4')]);
await rm(frames, { recursive: true });
