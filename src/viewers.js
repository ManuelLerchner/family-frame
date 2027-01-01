// An open page asks for news every 30 seconds, or every minute in a background tab.
const GONE_MS = 2 * 60_000;

// Counts open pages per kind ('family' or 'demo'). Who they are stays in memory and is never logged.
export function countViewers({ now = Date.now } = {}) {
  const lastSeen = new Map();
  return {
    seen: (kind, device) => lastSeen.set(`${kind} ${device}`, { kind, at: now() }),
    counts() {
      const counts = { family: 0, demo: 0 };
      for (const [key, { kind, at }] of lastSeen) {
        if (now() - at > GONE_MS) lastSeen.delete(key);
        else counts[kind] += 1;
      }
      return counts;
    },
  };
}
