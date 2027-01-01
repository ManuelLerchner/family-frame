function positiveNumber(name, fallback) {
  const value = Number(process.env[name] || fallback);
  if (!(value > 0)) throw new Error(`${name} must be a positive number`);
  return value;
}

const MIN_PASSWORD_LENGTH = 16;

function password(name) {
  const value = process.env[name];
  if (!value) return null;
  if (value.length < MIN_PASSWORD_LENGTH) throw new Error(`${name} must have at least ${MIN_PASSWORD_LENGTH} characters`);
  return value;
}

// PHONE_ANNA=<password> becomes user "anna", shown as "Anna".
function phones() {
  return Object.keys(process.env)
    .filter((name) => /^PHONE_[A-Z0-9]+$/.test(name) && process.env[name])
    .sort()
    .map((name) => {
      const user = name.slice('PHONE_'.length).toLowerCase();
      return { user, name: user[0].toUpperCase() + user.slice(1), password: password(name) };
    });
}

export const config = {
  familyPassword: password('FAMILY_PASSWORD'),
  phones: phones(),
  driveFolderId: process.env.DRIVE_FOLDER_ID || null,
  credentialsFile: process.env.GOOGLE_APPLICATION_CREDENTIALS || 'secrets/service-account.json',
  host: process.env.HOST || '127.0.0.1',
  port: positiveNumber('PORT', 3000),
  syncMinutes: positiveNumber('SYNC_MINUTES', 5),
};

const LOOPBACK = ['127.0.0.1', '::1', 'localhost'];
if (!config.familyPassword && !LOOPBACK.includes(config.host)) {
  throw new Error('Set FAMILY_PASSWORD, or HOST=127.0.0.1 to use it on this computer only');
}
