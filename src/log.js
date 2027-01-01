// One JSON object per line, which Loki can filter and chart. In a terminal, readable text.
// Logs are kept longer than positions, so they must never contain coordinates.
function write(level, event, fields) {
  const line = process.stdout.isTTY
    ? `${level === 'info' ? '' : `${level.toUpperCase()} `}${event} ${Object.entries(fields).map(([key, value]) => `${key}=${value}`).join(' ')}`
    : JSON.stringify({ level, event, ...fields });
  process.stdout.write(`${line}\n`);
}

export const log = {
  info: (event, fields = {}) => write('info', event, fields),
  warn: (event, fields = {}) => write('warn', event, fields),
  error: (event, fields = {}) => write('error', event, fields),
};
