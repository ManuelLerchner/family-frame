import { readFileSync } from 'node:fs';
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

// "anna:<password>, ben:<password>" gives the users "anna" and "ben", shown as "Anna" and "Ben".
// One variable for all, because SOPS leaves variable names readable and these are people's names.
export function parsePhones(text) {
  const phones = text.split(',').map((entry) => entry.trim()).filter(Boolean).map((entry) => {
    const [, name, password] = /^([^:\s]+):(\S+)$/.exec(entry) ?? [];
    if (!name) throw new Error('PHONES must look like "anna:<password>, ben:<password>"');
    return {
      user: name.toLowerCase(),
      name: name[0].toUpperCase() + name.slice(1),
      password: longEnough(`The password of ${name} in PHONES`, password),
    };
  });
  if (new Set(phones.map(({ user }) => user)).size < phones.length) throw new Error('PHONES lists a name twice');
  return phones;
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
  phones: parsePhones(process.env.PHONES ?? ''),
  driveFolderId: process.env.DRIVE_FOLDER_ID || null,
  googleCredentials: process.env.DRIVE_FOLDER_ID ? googleCredentials() : null,
  demoDir: path.join(ROOT, 'demo'),
  storageDir: process.env.STORAGE_DIR || ROOT,
  host: process.env.HOST || '127.0.0.1',
  port: positiveNumber('PORT', 3000),
  syncMinutes: positiveNumber('SYNC_MINUTES', 5),
};

const LOOPBACK = ['127.0.0.1', '::1', 'localhost'];
if (config.driveFolderId && !config.familyPassword && !LOOPBACK.includes(config.host)) {
  throw new Error('Set FAMILY_PASSWORD, or HOST=127.0.0.1 to use it on this computer only');
}
