// garage-common: secrets 1
// Secrets at rest: one list of every place that holds one (so sealing, opening, masking and "type it again" cannot forget a
// slot), and the sealing itself, done by the system keystore (Electron safeStorage) which only the desktop shell has.
// On disk a secret is `enc:v1:<base64>`; in memory and in the interface it is plain. Where no keystore exists it stays
// as it is and Settings says so. A sealed value cannot be read on another computer or account: it comes back empty.

import type { NotificationSettings } from './notify-settings.ts';

export interface Sealer {
  available(): boolean;
  seal(plain: string): string;
  /** Returns '' when the value cannot be opened here. */
  open(sealed: string): string;
}

export interface SecretSlot {
  /** Human name used in the "type it again" list. */
  id: 'telegram.botToken' | 'email.pass';
  get(s: NotificationSettings): string;
  set(s: NotificationSettings, value: string): void;
}

export const SECRET_SLOTS: SecretSlot[] = [
  { id: 'telegram.botToken', get: (s) => s.telegram.botToken, set: (s, v) => void (s.telegram.botToken = v) },
  { id: 'email.pass', get: (s) => s.email.pass, set: (s, v) => void (s.email.pass = v) },
];

export const SEALED_PREFIX = 'enc:v1:';

export function sealSettings(settings: NotificationSettings, sealer: Sealer | null): NotificationSettings {
  const copy = structuredClone(settings);
  if (!sealer?.available()) return copy;
  for (const slot of SECRET_SLOTS) {
    const value = slot.get(copy);
    if (value !== '' && !value.startsWith(SEALED_PREFIX)) slot.set(copy, SEALED_PREFIX + sealer.seal(value));
  }
  return copy;
}

/** Plain settings, and the slots that were sealed on another computer (they come back empty: type them again). */
export function openSettings(settings: NotificationSettings, sealer: Sealer | null): { settings: NotificationSettings; retype: string[] } {
  const copy = structuredClone(settings);
  const retype: string[] = [];
  for (const slot of SECRET_SLOTS) {
    const value = slot.get(copy);
    if (!value.startsWith(SEALED_PREFIX)) continue;
    const plain = sealer?.available() ? sealer.open(value.slice(SEALED_PREFIX.length)) : '';
    slot.set(copy, plain);
    if (plain === '') retype.push(slot.id);
  }
  return { settings: copy, retype };
}

/** Masks every known secret in a text (values under 4 characters are not masked, or the text becomes unreadable). */
export function maskSecrets(text: string, settings: NotificationSettings): string {
  let out = text;
  for (const slot of SECRET_SLOTS) {
    const value = slot.get(settings);
    if (value.length >= 4) out = out.split(value).join('***');
  }
  return out;
}
