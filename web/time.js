// Time input and output for the interface. Same rules as src/core/time.ts (a test keeps the two in step).

function roundHalfUp(value) {
  return Math.floor(value + 0.5);
}

/** ms, `1.5`, `1.5s`, `mm:ss[.mmm]`, `h:mm:ss[.mmm]`. Returns null when it is not a time. */
export function parseTimeInput(input) {
  if (typeof input === 'number') return Number.isFinite(input) && input >= 0 ? Math.round(input) : null;
  const text = String(input).trim();
  if (text === '') return null;
  if (/^\d+$/.test(text)) return Number(text);
  const secs = /^(\d+(?:\.\d+)?)\s*s?$/.exec(text);
  if (secs && (text.includes('.') || text.endsWith('s'))) return roundHalfUp(Number(secs[1]) * 1000);
  const clock = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(text);
  if (clock) {
    const h = clock[1] === undefined ? 0 : Number(clock[1]);
    const m = Number(clock[2]);
    const s = Number(clock[3]);
    if (m > 59 || s >= 60) return null;
    return roundHalfUp(((h * 60 + m) * 60 + s) * 1000);
  }
  return null;
}

/** `mm:ss.mmm` (or `h:mm:ss.mmm` from one hour). */
export function formatClock(ms) {
  const total = Math.max(0, Math.round(ms));
  const milli = total % 1000;
  const seconds = Math.floor(total / 1000) % 60;
  const minutes = Math.floor(total / 60000) % 60;
  const hours = Math.floor(total / 3600000);
  const pad = (n, w) => String(n).padStart(w, '0');
  const core = `${pad(minutes, 2)}:${pad(seconds, 2)}.${pad(milli, 3)}`;
  return hours > 0 ? `${hours}:${core}` : core;
}
