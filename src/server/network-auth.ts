// Sessions and login attempts for the network access (D-089). Sessions live in memory only: restarting G-Producer, changing
// the password or switching the access off logs everybody out.

import { randomBytes } from 'node:crypto';

export const SESSION_COOKIE = 'gp_session';
const SESSION_MS = 12 * 3_600_000;
const MAX_FAILURES = 5;
const LOCK_MS = 60_000;

export class Sessions {
  private readonly tokens = new Map<string, number>();
  private readonly now: () => number;
  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  create(): string {
    const token = randomBytes(32).toString('base64url');
    this.tokens.set(token, this.now() + SESSION_MS);
    return token;
  }

  valid(token: string | undefined): boolean {
    if (!token) return false;
    const until = this.tokens.get(token);
    if (until === undefined) return false;
    if (until < this.now()) {
      this.tokens.delete(token);
      return false;
    }
    return true;
  }

  end(token: string | undefined): void {
    if (token) this.tokens.delete(token);
  }

  clear(): void {
    this.tokens.clear();
  }

  cookie(token: string): string {
    return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}`;
  }

  static expiredCookie(): string {
    return `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
  }
}

export function cookieValue(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return undefined;
}

/** After five wrong passwords from one address, that address waits a minute. */
export class LoginLimiter {
  private readonly failures = new Map<string, { count: number; lockedUntil: number }>();
  private readonly now: () => number;
  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** Seconds to wait, or 0 when the address may try. */
  wait(address: string): number {
    const entry = this.failures.get(address);
    if (!entry || entry.lockedUntil <= this.now()) return 0;
    return Math.ceil((entry.lockedUntil - this.now()) / 1000);
  }

  fail(address: string): void {
    const entry = this.failures.get(address);
    const fresh = !entry || (entry.lockedUntil !== 0 && entry.lockedUntil <= this.now());
    const count = fresh ? 1 : entry.count + 1;
    this.failures.set(address, { count, lockedUntil: count >= MAX_FAILURES ? this.now() + LOCK_MS : 0 });
    if (this.failures.size > 500) this.failures.delete(this.failures.keys().next().value as string);
  }

  ok(address: string): void {
    this.failures.delete(address);
  }
}
