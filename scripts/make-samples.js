import { execFileSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const directory = path.join(import.meta.dirname, '../samples');
const scenes = [
  ['Holiday/Beach/sunset', 1920, 1200, '#f6a55f', '#7b3f61', '#ffe2a8'],
  ['Holiday/lake', 1920, 1200, '#9fd0dc', '#2f6075', '#fff6d8'],
  ['Holiday/forest', 1200, 1800, '#cfe0b0', '#2f5138', '#fffbe0'],
  ['Grandparents/night', 1920, 1200, '#27375e', '#0d142b', '#f3efd9'],
  ['desert', 1200, 1800, '#f3d3a0', '#a8583a', '#fff1cf'],
];

await rm(directory, { recursive: true, force: true });
for (const [name, w, h, sky, land, sun] of scenes) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <rect width="100%" height="100%" fill="${sky}"/>
    <circle cx="${w * 0.68}" cy="${h * 0.3}" r="${h * 0.09}" fill="${sun}"/>
    <path d="M0 ${h * 0.65} Q${w * 0.25} ${h * 0.35} ${w * 0.5} ${h * 0.62} T${w} ${h * 0.5} V${h} H0Z" fill="${land}" opacity=".55"/>
    <path d="M0 ${h * 0.82} Q${w * 0.3} ${h * 0.58} ${w * 0.6} ${h * 0.8} T${w} ${h * 0.72} V${h} H0Z" fill="${land}"/>
  </svg>`;
  const file = path.join(directory, `${name}.jpg`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, await sharp(Buffer.from(svg)).jpeg().toBuffer());
}
await mkdir(path.join(directory, 'Icons'));
for (const [name, color] of [['Anna', '#ffd27f'], ['Dad', '#9fd0dc']]) {
  const face = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="${color}"/>
    <circle cx="140" cy="160" r="26"/><circle cx="260" cy="160" r="26"/><path d="M110 250Q200 350 290 250" fill="none" stroke="#000" stroke-width="22"/></svg>`;
  await sharp(Buffer.from(face)).png().toFile(path.join(directory, `Icons/${name}.png`));
}
// HEVC like an iPhone video, so the sample also exercises conversion.
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=6',
  '-c:v', 'libx265', '-x265-params', 'log-level=error', '-tag:v', 'hvc1', path.join(directory, 'Grandparents/clip.mov')]);
console.log(`Wrote ${scenes.length} sample photos and 1 video`);
