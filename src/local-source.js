import { copyFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

const PHOTO = /\.(jpe?g|png|webp|heic|heif)$/i;
const VIDEO = /\.(mp4|mov|webm|mkv)$/i;

export function localSource(directory) {
  return {
    async list() {
      const names = (await readdir(directory, { recursive: true }))
        .filter((name) => PHOTO.test(name) || VIDEO.test(name));
      return Promise.all(names.map(async (name) => ({
        id: name,
        version: String((await stat(path.join(directory, name))).mtimeMs),
        name,
        kind: VIDEO.test(name) ? 'video' : 'photo',
        folders: name.split(path.sep).slice(0, -1),
        taken: null,
      })));
    },
    download: (id, file) => copyFile(path.join(directory, id), file),
  };
}
