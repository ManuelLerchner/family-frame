import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const COOKIE = 'family-frame';
const SESSION_SECONDS = 365 * 24 * 3600;
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60_000;

const digest = (text) => createHash('sha256').update(text).digest();
// Hashing first gives equal lengths, which timingSafeEqual requires.
const sameSecret = (a, b) => timingSafeEqual(digest(a), digest(b));

function failureLimit(now) {
  const failures = new Map();
  return {
    isBlocked(key) {
      for (const [other, { since }] of failures) {
        if (now() - since > FAILURE_WINDOW_MS) failures.delete(other);
      }
      return (failures.get(key)?.count ?? 0) >= MAX_FAILURES;
    },
    add(key) {
      const { count, since } = failures.get(key) ?? { count: 0, since: now() };
      failures.set(key, { count: count + 1, since });
    },
    clear: (key) => failures.delete(key),
  };
}

// Sessions are signed with the password itself, so changing it logs every device out.
export function familyLogin({ password, now = Date.now }) {
  const limit = failureLimit(now);
  const sign = (expires) => createHmac('sha256', password).update(`session:${expires}`).digest('hex');

  return {
    hasSession(req) {
      const match = new RegExp(`(?:^|; )${COOKIE}=(\\d+)\\.([0-9a-f]{64})(?:;|$)`).exec(req.headers.cookie ?? '');
      return match !== null && sameSecret(match[2], sign(match[1])) && Number(match[1]) > now() / 1000;
    },

    // Returns { cookie }, or { status } with 401 for a wrong password and 429 after too many.
    attempt(req, candidate) {
      const client = clientOf(req);
      if (limit.isBlocked(client)) return { status: 429 };
      if (!sameSecret(candidate, password)) {
        limit.add(client);
        return { status: 401 };
      }
      limit.clear(client);
      const expires = Math.floor(now() / 1000) + SESSION_SECONDS;
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return {
        cookie: `${COOKIE}=${expires}.${sign(expires)}; Path=/; Max-Age=${SESSION_SECONDS}; HttpOnly; SameSite=Lax${secure}`,
      };
    },
  };
}

// The last entry is the one our own proxy added; earlier ones can be made up by the client.
export function clientOf(req) {
  return req.headers['x-forwarded-for']?.split(',').at(-1).trim() || req.socket.remoteAddress;
}
