import path from 'node:path';
import { createApp } from './app.js';
import { familyLogin } from './auth.js';
import { config } from './config.js';
import { driveSource } from './drive-source.js';
import { openLibrary } from './library.js';
import { localSource } from './local-source.js';
import { log } from './log.js';
import { createUprightJudge } from './upright.js';
import { countViewers } from './viewers.js';

const LOG_VIEWERS_MS = 5 * 60_000;

// Each view has its own cache, so a demo address can never lead to a family photo.
async function openView(name, { source, describe, ...libraryOptions }) {
  const cacheDir = path.join(config.storageDir, 'cache', name);
  return { library: await openLibrary({ source, cacheDir, ...libraryOptions }), describe, cacheDir };
}

const demo = await openView('demo', {
  source: localSource(config.demoDir),
  // The dashboard counts the family's photos only.
  log: { ...log, info() {} },
});
async function openFamilyView() {
  const source = driveSource({ folderId: config.driveFolderId, credentials: config.googleCredentials });
  const describe = () => ({ folder: source.folder(), syncMinutes: config.syncMinutes });
  const uprightJudge = config.orientationModel ? createUprightJudge(config.orientationModel) : null;
  return openView('drive', { source, describe, uprightJudge, size: config.cacheFiles, swapsPerHour: config.swapsPerHour });
}
const family = config.driveFolderId ? await openFamilyView() : null;

async function sync() {
  // The library logs failures; the frame goes on with its cached photos.
  const { more } = await family.library.sync().catch(() => ({ more: false }));
  setTimeout(sync, more ? 0 : config.syncMinutes * 60_000);
}

const viewers = countViewers();
setInterval(() => log.info('viewers', viewers.counts()), LOG_VIEWERS_MS);

createApp({
  demo,
  viewers,
  family,
  login: family && config.familyPassword ? familyLogin({ password: config.familyPassword }) : null,
})
  .listen(config.port, config.host, () => {
    log.info('started', { url: `http://${config.host}:${config.port}`, demoOnly: family === null });
    demo.library.sync().catch(() => {});
    if (family) sync();
  });
