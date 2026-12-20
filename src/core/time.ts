// Time input and output. Internally every time is an integer number of milliseconds (DECISIONS D-005).

/**
 * Accepts a number of ms, or a string: `1500` (ms), `1.5s`, `1.5` (seconds with a fraction),
 * `01:02.500` / `1:02` (mm:ss[.mmm]) or `1:02:03.250` (h:mm:ss[.mmm]).
 * Fractions of a millisecond are rounded half up. Returns null when the input is not a time.
 */
export function parseTimeInput(input: string | number): number | null {
  if (typeof input === 'number') return Number.isFinite(input) && input >= 0 ? Math.round(input) : null;
  const text = input.trim();
  if (text === '') return null;
  if (/^\d+$/.test(text)) return Number(text);
  const secs = /^(\d+(?:\.\d+)?)\s*s?$/.exec(text);
  if (secs?.[1] !== undefined && (text.includes('.') || text.endsWith('s'))) return roundHalfUp(Number(secs[1]) * 1000);
  const clock = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(text);
  if (clock?.[2] !== undefined && clock[3] !== undefined) {
    const h = clock[1] === undefined ? 0 : Number(clock[1]);
    const m = Number(clock[2]);
    const s = Number(clock[3]);
    if (m > 59 || s >= 60) return null;
    return roundHalfUp(((h * 60 + m) * 60 + s) * 1000);
  }
  return null;
}

function roundHalfUp(value: number): number {
  return Math.floor(value + 0.5);
}

/** `mm:ss.mmm` (or `h:mm:ss.mmm` from one hour). */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const milli = total % 1000;
  const seconds = Math.floor(total / 1000) % 60;
  const minutes = Math.floor(total / 60000) % 60;
  const hours = Math.floor(total / 3600000);
  const pad = (n: number, w: number): string => String(n).padStart(w, '0');
  const core = `${pad(minutes, 2)}:${pad(seconds, 2)}.${pad(milli, 3)}`;
  return hours > 0 ? `${hours}:${core}` : core;
}

/** Seconds with exactly three decimals, as printed in ffmpeg arguments (`-t 65.300`). */
export function secondsArg(ms: number): string {
  return (Math.round(ms) / 1000).toFixed(3);
}
