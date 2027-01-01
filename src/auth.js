import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const COOKIE = 'family-frame';
const SESSION_SECONDS = 365 * 24 * 3600;
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60_000;

const digest = (text) => createHash('sha256').update(text).digest();
// Hashing first gives equal lengths, which timingSafeEqual requires.
const sameSecret = (a, b) => timingSafeEqual(digest(a), digest(b));

// Sessions are signed with the password itself, so changing it logs every device out.
export function familyLogin({ password, now = Date.now }) {
  const failures = new Map();
  const sign = (expires) => createHmac('sha256', password).update(`session:${expires}`).digest('hex');

  function recentFailures(client) {
    for (const [key, entry] of failures) {
      if (now() - entry.since > FAILURE_WINDOW_MS) failures.delete(key);
    }
    return failures.get(client)?.count ?? 0;
  }

  return {
    hasSession(req) {
      const match = new RegExp(`(?:^|; )${COOKIE}=(\\d+)\\.([0-9a-f]{64})(?:;|$)`).exec(req.headers.cookie ?? '');
      return match !== null && sameSecret(match[2], sign(match[1])) && Number(match[1]) > now() / 1000;
    },

    // Returns { cookie }, or { status } with 401 for a wrong password and 429 after too many.
    attempt(req, candidate) {
      const client = clientOf(req);
      const count = recentFailures(client);
      if (count >= MAX_FAILURES) return { status: 429 };
      if (!sameSecret(candidate, password)) {
        failures.set(client, { count: count + 1, since: failures.get(client)?.since ?? now() });
        return { status: 401 };
      }
      failures.delete(client);
      const expires = Math.floor(now() / 1000) + SESSION_SECONDS;
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return {
        cookie: `${COOKIE}=${expires}.${sign(expires)}; Path=/; Max-Age=${SESSION_SECONDS}; HttpOnly; SameSite=Lax${secure}`,
      };
    },
  };
}

// The last entry is the one our own proxy added; earlier ones can be made up by the client.
function clientOf(req) {
  return req.headers['x-forwarded-for']?.split(',').at(-1).trim() || req.socket.remoteAddress;
}

// Returns the phone whose username and password the request carries, or null.
// No lockout: it would let strangers stop a phone from reporting. Long passwords are enforced instead.
export function phoneOf(req, phones) {
  const encoded = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(req.headers.authorization ?? '');
  if (!encoded) return null;
  const [, user, password] = /^([^:]*):(.*)$/s.exec(Buffer.from(encoded[1], 'base64').toString()) ?? [];
  const phone = phones.find((candidate) => candidate.user === user?.toLowerCase());
  return phone && sameSecret(password, phone.password) ? phone : null;
}
