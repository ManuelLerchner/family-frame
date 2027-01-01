import path from 'node:path';
import { createApp } from './app.js';
import { familyLogin } from './auth.js';
import { config } from './config.js';
import { driveSource } from './drive-source.js';
import { openLibrary } from './library.js';
import { localSource } from './local-source.js';
import { demoLocations } from './locations.js';
import { openTracks } from './tracks.js';

const root = path.join(import.meta.dirname, '..');
const source = config.driveFolderId
  ? driveSource({ folderId: config.driveFolderId, credentialsFile: path.resolve(root, config.credentialsFile) })
  : localSource(path.join(root, 'samples'));
// Separate caches, so switching sources never mixes sample and family photos.
const cacheDir = path.join(root, 'cache', config.driveFolderId ? 'drive' : 'samples');

const SAVE_TRACKS_MS = 5 * 60_000;
const tracks = await openTracks({ file: path.join(root, 'data/tracks.json'), phones: config.phones });
// Made-up people only while trying things out, never next to real photos behind a login.
const demo = config.phones.length === 0 && !config.familyPassword;

const library = await openLibrary({ source, cacheDir });

async function sync() {
  try {
    const { total, added, failed } = await library.sync();
    console.log(`Synced: ${total} photos and videos, ${added} new, ${failed} failed`);
  } catch (error) {
    console.error(`Sync failed, still showing ${library.items().length} cached items: ${error.message}`);
  }
  setTimeout(sync, config.syncMinutes * 60_000);
}

// Saved in intervals rather than per position, to spare the Pi's SD card.
setInterval(() => {
  tracks.save().catch((error) => console.error(`Could not save positions: ${error.message}`));
}, SAVE_TRACKS_MS);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    tracks.save().then(() => process.exit(0), (error) => {
      console.error(`Could not save positions: ${error.message}`);
      process.exit(1);
    });
  });
}

createApp({
  library,
  locations: demo ? demoLocations() : tracks,
  cacheDir,
  login: config.familyPassword ? familyLogin({ password: config.familyPassword }) : null,
  phones: config.phones,
  tracks,
})
  .listen(config.port, config.host, () => {
    console.log(`Family Frame on http://${config.host}:${config.port} (${config.driveFolderId ? 'Google Drive' : 'samples'})`);
    sync();
  });
