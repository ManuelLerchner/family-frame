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

const SAVE_TRACKS_MS = 5 * 60_000;
const tracks = await openTracks({ file: path.join(config.storageDir, 'data/tracks.json'), phones: config.phones });

// Each view has its own cache, so a demo address can never lead to a family photo.
async function openView(name, { source, locations, describe, ...libraryOptions }) {
  const cacheDir = path.join(config.storageDir, 'cache', name);
  return { library: await openLibrary({ source, cacheDir, ...libraryOptions }), locations, describe, cacheDir };
}

const demo = await openView('demo', {
  source: localSource(config.demoDir),
  locations: demoLocations(),
  // The dashboard counts the family's photos only.
  log: { ...log, info() {} },
});
async function openFamilyView() {
  const source = driveSource({ folderId: config.driveFolderId, credentials: config.googleCredentials });
  const describe = () => ({ folder: source.folder(), syncMinutes: config.syncMinutes });
  return openView('drive', { source, locations: tracks, describe });
}
const family = config.driveFolderId ? await openFamilyView() : null;

async function sync() {
  // The library logs failures; the frame goes on with its cached photos.
  await family.library.sync().catch(() => {});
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
  demo,
  family,
  login: family && config.familyPassword ? familyLogin({ password: config.familyPassword }) : null,
  phoneLogin: phoneLogin({ phones: config.phones }),
  tracks,
})
  .listen(config.port, config.host, () => {
    log.info('started', {
      url: `http://${config.host}:${config.port}`, demoOnly: family === null, phones: config.phones.length,
    });
    demo.library.sync().catch(() => {});
    if (family) sync();
  });
