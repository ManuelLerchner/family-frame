import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');

function positiveNumber(name, fallback) {
  const value = Number(process.env[name] || fallback);
  if (!(value > 0)) throw new Error(`${name} must be a positive number`);
  return value;
}

const MIN_PASSWORD_LENGTH = 8;

function longEnough(name, value) {
  if (value.length < MIN_PASSWORD_LENGTH) throw new Error(`${name} needs at least ${MIN_PASSWORD_LENGTH} characters`);
  return value;
}

// The key itself where a file is impractical, otherwise the path to it.
function googleCredentials() {
  const encoded = process.env.GOOGLE_SERVICE_ACCOUNT_BASE64;
  const text = encoded
    ? Buffer.from(encoded, 'base64').toString()
    : readFileSync(path.resolve(ROOT, process.env.GOOGLE_APPLICATION_CREDENTIALS || 'secrets/service-account.json'), 'utf8');
  return JSON.parse(text);
}

export const config = {
  familyPassword: process.env.FAMILY_PASSWORD ? longEnough('FAMILY_PASSWORD', process.env.FAMILY_PASSWORD) : null,
  driveFolderId: process.env.DRIVE_FOLDER_ID || null,
  googleCredentials: process.env.DRIVE_FOLDER_ID ? googleCredentials() : null,
  demoDir: path.join(ROOT, 'demo'),
  storageDir: process.env.STORAGE_DIR || ROOT,
  // Optional: without it, photos lying on their side are only turned by hand.
  orientationModel: [process.env.ORIENTATION_MODEL, path.join(ROOT, 'models/orientation.onnx')].find((file) => file && existsSync(file)) ?? null,
  host: process.env.HOST || '127.0.0.1',
  port: positiveNumber('PORT', 3000),
  syncMinutes: positiveNumber('SYNC_MINUTES', 5),
  cacheFiles: positiveNumber('CACHE_FILES', 5000),
  swapsPerHour: positiveNumber('SWAPS_PER_HOUR', 10),
};

const LOOPBACK = ['127.0.0.1', '::1', 'localhost'];
if (config.driveFolderId && !config.familyPassword && !LOOPBACK.includes(config.host)) {
  throw new Error('Set FAMILY_PASSWORD, or HOST=127.0.0.1 to use it on this computer only');
}
