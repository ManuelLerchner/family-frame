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
function clientOf(req) {
  return req.headers['x-forwarded-for']?.split(',').at(-1).trim() || req.socket.remoteAddress;
}

// Phones send their username and password with every position.
export function phoneLogin({ phones, now = Date.now }) {
  const limit = failureLimit(now);
  return {
    // Returns { phone }, or { status } with 401 for wrong credentials and 429 after too many,
    // plus { user } if that phone exists.
    attempt(req) {
      const encoded = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(req.headers.authorization ?? '');
      if (!encoded) return { status: 401 };
      const [, name, password] = /^([^:]*):(.*)$/s.exec(Buffer.from(encoded[1], 'base64').toString()) ?? [];
      const phone = phones.find(({ user }) => user === name?.toLowerCase());
      if (!phone) return { status: 401 };
      // Counted per phone and address: neither a stranger nor one misconfigured phone blocks the others.
      const key = `${phone.user} ${clientOf(req)}`;
      if (limit.isBlocked(key)) return { status: 429, user: phone.user };
      if (!sameSecret(password, phone.password)) {
        limit.add(key);
        return { status: 401, user: phone.user };
      }
      limit.clear(key);
      return { phone };
    },
  };
}
