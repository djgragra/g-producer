// garage-common: notify 1
// The channels: Telegram and email (the desktop notice is shown by the desktop shell). Every send is tried three times: right
// away, after 10 s, after 60 s; each channel on its own, so a failing one never stops the other. The result is { ok } or
// { ok: false, error }, never an exception. The bot token and the mail password never appear in an error, a log or a message.

import { channelProblem } from './notify-settings.ts';
import type { NotificationSettings } from './notify-settings.ts';
import { maskSecrets } from './secrets.ts';
import { sendMail } from './smtp.ts';

export type SendResult = { ok: true } | { ok: false; error: string };

export interface NotifyDeps {
  fetch: typeof fetch;
  sleep(ms: number): Promise<void>;
  /** The mail transport (tests replace it). */
  mail: typeof sendMail;
  /** Shows a desktop notice (only the desktop shell gives one). */
  desktop?: ((title: string, body: string) => void) | undefined;
}

export const RETRY_DELAYS_MS = [0, 10_000, 60_000];
const TELEGRAM_LIMIT = 4000;

export const realDeps = (desktop?: NotifyDeps['desktop']): NotifyDeps => ({
  fetch: (...args) => fetch(...args),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  mail: sendMail,
  desktop,
});

async function withRetries(attempt: () => Promise<void>, sleep: NotifyDeps['sleep'], delays: number[]): Promise<SendResult> {
  let last = '';
  for (const delay of delays) {
    if (delay > 0) await sleep(delay);
    try {
      await attempt();
      return { ok: true };
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
  }
  return { ok: false, error: last };
}

/** One Telegram message to every recipient; one bad recipient never stops the others. */
export async function sendTelegram(settings: NotificationSettings, text: string, deps: NotifyDeps, delays = RETRY_DELAYS_MS): Promise<SendResult> {
  const problem = channelProblem(settings, 'telegram');
  if (problem) return { ok: false, error: problem };
  const { botToken, recipients } = settings.telegram;
  const body = text.length > TELEGRAM_LIMIT ? `${text.slice(0, TELEGRAM_LIMIT - 1)}…` : text;
  const failures: string[] = [];
  for (const who of recipients) {
    const result = await withRetries(
      async () => {
        const res = await deps.fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: who.chatId, text: body, disable_web_page_preview: true }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) {
          const detail = await res.json().then((j: { description?: string }) => j.description ?? '').catch(() => '');
          throw new Error(`${res.status} ${detail}`.trim());
        }
      },
      deps.sleep,
      delays,
    );
    if (!result.ok) failures.push(`${who.note || 'recipient'} (${who.chatId}): ${result.error}`);
  }
  return failures.length === 0 ? { ok: true } : { ok: false, error: maskSecrets(failures.join(' | '), settings) };
}

/** One message to all the recipients, all in Bcc. */
export async function sendEmail(settings: NotificationSettings, subject: string, text: string, deps: NotifyDeps, delays = RETRY_DELAYS_MS): Promise<SendResult> {
  const problem = channelProblem(settings, 'email');
  if (problem) return { ok: false, error: problem };
  const e = settings.email;
  const result = await withRetries(
    () => deps.mail({ host: e.host, port: e.port, secure: e.secure, user: e.user, pass: e.pass, from: e.from, allowSelfSigned: e.allowSelfSigned }, { recipients: e.recipients, subject, text }),
    deps.sleep,
    delays,
  );
  return result.ok ? result : { ok: false, error: maskSecrets(result.error, settings) };
}

export type ChannelName = 'desktop' | 'telegram' | 'email';
export type DeliveryReport = Partial<Record<ChannelName, SendResult>>;

/** Sends to every channel that is switched on and set up. Returns what each did (a channel that is off is not in the report). */
export async function notifyAll(settings: NotificationSettings, message: { subject: string; body: string }, deps: NotifyDeps, delays = RETRY_DELAYS_MS): Promise<DeliveryReport> {
  const report: DeliveryReport = {};
  if (settings.desktop && deps.desktop) {
    try {
      deps.desktop(message.subject, message.body);
      report.desktop = { ok: true };
    } catch (error) {
      report.desktop = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  const jobs: Promise<void>[] = [];
  if (settings.telegram.enabled) jobs.push(sendTelegram(settings, `${message.subject}\n\n${message.body}`, deps, delays).then((r) => void (report.telegram = r)));
  if (settings.email.enabled) jobs.push(sendEmail(settings, message.subject, message.body, deps, delays).then((r) => void (report.email = r)));
  await Promise.all(jobs);
  return report;
}

export const delivered = (report: DeliveryReport): boolean => Object.values(report).some((r) => r?.ok === true);
