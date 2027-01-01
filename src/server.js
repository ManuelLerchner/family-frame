import path from 'node:path';
import { createApp } from './app.js';
import { familyLogin, phoneLogin } from './auth.js';
import { config } from './config.js';
import { driveSource } from './drive-source.js';
import { openLibrary } from './library.js';
import { localSource } from './local-source.js';
import { log } from './log.js';
import { demoLocations } from './locations.js';
import { openTracks } from './tracks.js';

const source = config.driveFolderId
  ? driveSource({ folderId: config.driveFolderId, credentials: config.googleCredentials })
  : localSource(config.samplesDir);
// Separate caches, so switching sources never mixes sample and family photos.
const cacheDir = path.join(config.storageDir, 'cache', config.driveFolderId ? 'drive' : 'samples');

const SAVE_TRACKS_MS = 5 * 60_000;
const tracks = await openTracks({ file: path.join(config.storageDir, 'data/tracks.json'), phones: config.phones });
// Made-up people only while trying things out, never next to real photos behind a login.
const demo = config.phones.length === 0 && !config.familyPassword;

const library = await openLibrary({ source, cacheDir });

async function sync() {
  // The library logs failures; the frame goes on with its cached photos.
  await library.sync().catch(() => {});
  setTimeout(sync, config.syncMinutes * 60_000);
}

// Saved in intervals rather than per position, to spare the Pi's SD card.
setInterval(() => {
  tracks.save().catch((error) => log.error('positions_not_saved', { reason: error.message }));
}, SAVE_TRACKS_MS);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    tracks.save().then(() => process.exit(0), (error) => {
      log.error('positions_not_saved', { reason: error.message });
      process.exit(1);
    });
  });
}

createApp({
  library,
  locations: demo ? demoLocations() : tracks,
  cacheDir,
  login: config.familyPassword ? familyLogin({ password: config.familyPassword }) : null,
  phoneLogin: phoneLogin({ phones: config.phones }),
  tracks,
})
  .listen(config.port, config.host, () => {
    log.info('started', {
      url: `http://${config.host}:${config.port}`, source: config.driveFolderId ? 'drive' : 'samples', phones: config.phones.length,
    });
    sync();
  });
