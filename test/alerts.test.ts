// Alerts: texts, secrets, the channels (fake network and fake mail server), what is announced and when, the server routes.
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { AlertState } from '../src/app/alert-state.ts';
import { evaluateAlerts, graceMs, healthOf, periodMs } from '../src/app/alerts.ts';
import { ALERT_TEXT_KEYS, alertTexts, buildAlert } from '../src/app/alert-texts.ts';
import { sendEmail, sendTelegram } from '../src/app/notify.ts';
import type { NotifyDeps } from '../src/app/notify.ts';
import { DEFAULT_NOTIFICATIONS, normalizeNotifications, NotificationStore, parseAddresses } from '../src/app/notify-settings.ts';
import type { NotificationSettings } from '../src/app/notify-settings.ts';
import { failureStreak, readRunLog, recordRun } from '../src/app/runlog.ts';
import type { RunEntry } from '../src/app/runlog.ts';
import { maskSecrets, openSettings, SEALED_PREFIX, sealSettings } from '../src/app/secrets.ts';
import type { Sealer } from '../src/app/secrets.ts';
import { sendMail } from '../src/app/smtp.ts';
import type { ProductionSpec } from '../src/core/types.ts';
import { validateConfig } from '../src/core/validate.ts';
import { startServer } from '../src/server/server.ts';
import type { RunningServer } from '../src/server/server.ts';
import { makeFixture } from './e2e-helpers.ts';

const TOKEN = '123456:ABCDEFGHIJKLMNOPQRSTUVWX_-abc';
const dir = () => mkdtempSync(join(tmpdir(), 'gp-alerts-'));
const settings = (patch: Partial<NotificationSettings> = {}): NotificationSettings => ({ ...structuredClone(DEFAULT_NOTIFICATIONS), ...patch });
const show = (id: string, extra: Partial<ProductionSpec> = {}): ProductionSpec => ({ id, name: id.toUpperCase(), elements: [{ type: 'vox', slot: 'v' }], ...extra }) as ProductionSpec;
const run = (at: string, ok: boolean, message: string | null = null): RunEntry => ({ at, ok, error: ok ? null : 'RENDER_FAILED', message });
const H = 3_600_000;

test('texts: English, Italian and Spanish have the same keys, the prefix carries the installation', () => {
  for (const lang of ['it', 'es'] as const) assert.deepEqual(Object.keys(alertTexts(lang)).sort(), [...ALERT_TEXT_KEYS].sort());
  const m = buildAlert('it', { kind: 'failed', show: 'TG delle 8', failures: 2, reason: 'file mancante' }, 'Radio 1');
  assert.equal(m.subject, '[G-Producer · Radio 1] Montaggio fallito: TG delle 8');
  assert.match(m.body, /2 volta\/e di fila/);
  assert.match(m.body, /file mancante/);
  assert.match(buildAlert('en', { kind: 'overdue', show: 'X', every: { every: 1, unit: 'days' }, hours: 30 }).body, /every 1 day\(s\) and has not run for 30 hours/);
  assert.match(buildAlert('es', { kind: 'overdue', show: 'X', every: { every: 6, unit: 'hours' }, never: true }).body, /desde que se configuró/);
});

test('settings: bad values fall back, addresses are parsed, the colours of nothing are never invented', () => {
  assert.deepEqual(parseAddresses('a@example.com, b@example.com;A@Example.com\nnot-an-address'), ['a@example.com', 'b@example.com']);
  assert.equal(parseAddresses(Array.from({ length: 30 }, (_, i) => `u${i}@example.com`)).length, 20);
  const n = normalizeNotifications({ failAfter: 0, language: 'fr', telegram: { enabled: true, botToken: TOKEN, recipients: [{ chatId: '12', note: 'me' }, { chatId: 'bad id' }] }, email: { port: 99999, recipients: 'a@example.com b@example.org' }, rogue: 1 });
  assert.equal(n.failAfter, 1);
  assert.equal(n.language, 'en');
  assert.deepEqual(n.telegram.recipients, [{ chatId: '12', note: 'me' }]);
  assert.equal(n.email.port, 587);
  assert.deepEqual(n.email.recipients, ['a@example.com', 'b@example.org']);
  assert.equal('rogue' in n, false);
});

const fakeSealer: Sealer = { available: () => true, seal: (p) => Buffer.from(`k:${p}`).toString('base64'), open: (s) => (Buffer.from(s, 'base64').toString().startsWith('k:') ? Buffer.from(s, 'base64').toString().slice(2) : '') };

test('secrets: sealed on disk, plain in memory, a value sealed elsewhere must be typed again, masked in text', async () => {
  const s = settings();
  s.telegram.botToken = TOKEN;
  s.email.pass = 'hunter22';
  const sealed = sealSettings(s, fakeSealer);
  assert.ok(sealed.telegram.botToken.startsWith(SEALED_PREFIX) && sealed.email.pass.startsWith(SEALED_PREFIX));
  assert.equal(s.telegram.botToken, TOKEN, 'the original is untouched');
  assert.deepEqual(openSettings(sealed, fakeSealer), { settings: s, retype: [] });
  const foreign = openSettings(sealed, { ...fakeSealer, open: () => '' });
  assert.deepEqual(foreign.retype, ['telegram.botToken', 'email.pass']);
  assert.equal(foreign.settings.email.pass, '');
  assert.equal(sealSettings(s, null).email.pass, 'hunter22', 'no keystore: left as it is');
  assert.equal(maskSecrets(`bad ${TOKEN} and hunter22 and ab`, s), 'bad *** and *** and ab');

  const d = dir();
  const store = new NotificationStore(join(d, 'config.json'), fakeSealer, {});
  await store.save({ ...s, telegram: { ...s.telegram, enabled: true, recipients: [{ chatId: '5', note: 'me' }] } });
  const onDisk = readFileSync(store.path, 'utf8');
  assert.ok(!onDisk.includes(TOKEN) && !onDisk.includes('hunter22'), 'no secret in the file');
  const back = await store.load();
  assert.equal(back.settings.telegram.botToken, TOKEN);
  assert.equal(back.sealed, true);
  // headless: the environment wins and is never written
  const headless = new NotificationStore(join(d, 'config.json'), null, { G_PRODUCER_SMTP_PASSWORD: 'from-env-pass' });
  assert.equal((await headless.load()).settings.email.pass, 'from-env-pass');
  await assert.rejects(store.save({ ...s, telegram: { ...s.telegram, enabled: true, botToken: 'nope', recipients: [{ chatId: '5', note: '' }] } }), /Telegram/);
});

const noSleep = async () => {};
function fakeNet(answers: (url: string, body: any) => { ok: boolean; status?: number; description?: string }) {
  const calls: { url: string; body: any }[] = [];
  const fetchFn = (async (url: string, init: any) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    const a = answers(url, body);
    return { ok: a.ok, status: a.status ?? (a.ok ? 200 : 400), json: async () => ({ description: a.description }) } as any;
  }) as unknown as typeof fetch;
  return { calls, deps: { fetch: fetchFn, sleep: noSleep, mail: sendMail } as NotifyDeps };
}

test('telegram: every recipient, one bad one does not stop the others, the token never shows in an error', async () => {
  const s = settings();
  s.telegram = { enabled: true, botToken: TOKEN, recipients: [{ chatId: '1', note: 'boss' }, { chatId: '2', note: 'tech' }] };
  const net = fakeNet((_u, b) => (b.chat_id === '1' ? { ok: false, description: `chat not found for ${TOKEN}` } : { ok: true }));
  const r = await sendTelegram(s, 'x'.repeat(5000), net.deps);
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.match(r.error, /boss \(1\)/);
    assert.ok(!r.error.includes(TOKEN));
    assert.ok(!r.error.includes('tech'));
  }
  const sent = net.calls.filter((c) => c.body.chat_id === '2');
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.body.text.length, 4000);
  assert.equal(sent[0]?.body.disable_web_page_preview, true);
});

test('retries: three tries (now, 10 s, 60 s), then the error', async () => {
  const s = settings();
  s.telegram = { enabled: true, botToken: TOKEN, recipients: [{ chatId: '1', note: '' }] };
  const waits: number[] = [];
  let n = 0;
  const net = fakeNet(() => (++n < 3 ? { ok: false, status: 500 } : { ok: true }));
  const ok = await sendTelegram(s, 'hi', { ...net.deps, sleep: async (ms) => void waits.push(ms) });
  assert.deepEqual(ok, { ok: true });
  assert.deepEqual(waits, [10_000, 60_000]);
  n = -10;
  assert.equal((await sendTelegram(s, 'hi', net.deps)).ok, false);
});

/** A small mail server that records the conversation. */
async function fakeSmtp(options: { refuse?: string[]; starttls?: boolean } = {}) {
  const log: string[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    sock.setEncoding('utf8');
    let data = false;
    let body = '';
    sock.write('220 fake ESMTP\r\n');
    sock.on('data', (chunk: string) => {
      if (data) {
        body += chunk;
        if (body.endsWith('\r\n.\r\n')) {
          log.push(`DATA:${body}`);
          data = false;
          sock.write('250 queued\r\n');
        }
        return;
      }
      for (const line of chunk.split('\r\n').filter(Boolean)) {
        log.push(line);
        if (line.startsWith('EHLO')) sock.write(options.starttls ? '250-fake\r\n250 STARTTLS\r\n' : '250 fake\r\n');
        else if (line.startsWith('RCPT')) sock.write(options.refuse?.some((r) => line.includes(r)) ? '550 no such user\r\n' : '250 ok\r\n');
        else if (line === 'DATA') {
          data = true;
          body = '';
          sock.write('354 go\r\n');
        } else if (line === 'QUIT') sock.end('221 bye\r\n');
        else sock.write('250 ok\r\n');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  return { port, log, close: () => new Promise<void>((resolve) => (sockets.forEach((c) => c.destroy()), server.close(() => resolve()))) };
}

const mailOptions = (port: number, extra = {}) => ({ host: '127.0.0.1', port, secure: false, user: '', pass: '', from: 'g@radio.example', allowSelfSigned: false, ...extra });

test('email: one message, all recipients in the envelope, the sender is not one of them and is not in To', async () => {
  const srv = await fakeSmtp();
  try {
    await sendMail(mailOptions(srv.port), { recipients: ['a@example.com', 'b@example.org'], subject: '[G-Producer] Montaggio fallito: è', text: 'ciao è' });
    assert.deepEqual(srv.log.filter((l) => l.startsWith('RCPT')), ['RCPT TO:<a@example.com>', 'RCPT TO:<b@example.org>']);
    const data = srv.log.find((l) => l.startsWith('DATA:')) as string;
    assert.match(data, /To: "?undisclosed-recipients"?:;/);
    assert.ok(!/^To:.*g@radio\.example/m.test(data) && !data.includes('RCPT'));
    assert.match(data, /Subject: =\?UTF-8\?[BQ]\?/);
    assert.match(data, /Content-Transfer-Encoding: quoted-printable/);
    assert.match(data, /\r\n\r\nciao =C3=A8\r\n\.\r\n$/); // 'è' is =C3=A8 in UTF-8
  } finally {
    await srv.close();
  }
});

test('email: a refused recipient is named; all refused is an error; a password never goes without encryption', async () => {
  const srv = await fakeSmtp({ refuse: ['bad@example.com'] });
  try {
    await assert.rejects(sendMail(mailOptions(srv.port), { recipients: ['ok@example.com', 'bad@example.com'], subject: 's', text: 't' }), /refused: bad@example\.com/);
    assert.ok(srv.log.some((l) => l.startsWith('DATA:')), 'the accepted one still got the message');
    await assert.rejects(sendMail(mailOptions(srv.port), { recipients: ['bad@example.com'], subject: 's', text: 't' }), /all recipients were rejected: 550/);
    const before = srv.log.length;
    await assert.rejects(sendMail(mailOptions(srv.port, { user: 'me', pass: 'secret-pass' }), { recipients: ['ok@example.com'], subject: 's', text: 't' }), /not sent without it/);
    assert.ok(!srv.log.slice(before).some((l) => l.includes('AUTH') || l.includes('secret-pass')), 'the password was not sent');
  } finally {
    await srv.close();
  }
});

test('email through sendEmail: the password is masked in the error', async () => {
  const s = settings();
  s.email = { ...s.email, enabled: true, host: 'h', from: 'g@example.com', recipients: ['a@example.com'], pass: 'hunter22' };
  const r = await sendEmail(s, 'sub', 'body', { fetch, sleep: noSleep, mail: async () => Promise.reject(new Error('login failed for hunter22')) });
  assert.deepEqual(r, { ok: false, error: 'login failed for ***' });
});

test('run history and streak', async () => {
  const cfg = join(dir(), 'config.json');
  await recordRun(cfg, 'a', run('2026-12-01T10:00:00Z', true));
  await recordRun(cfg, 'a', run('2026-12-01T11:00:00Z', false, 'boom'));
  await recordRun(cfg, 'a', run('2026-12-01T12:00:00Z', false));
  const log = await readRunLog(cfg);
  assert.equal(failureStreak(log.a ?? []), 2);
  for (let i = 0; i < 230; i++) await recordRun(cfg, 'b', run(`2026-12-02T10:${String(i).padStart(3, '0').slice(-2)}:00Z`, true));
  assert.equal((await readRunLog(cfg)).b?.length, 200, 'only the latest are kept');
  assert.deepEqual(await readRunLog(join(dir(), 'none.json')), {});
});

test('what is announced: failed once per streak, recovered only if switched on, late only if expected, and again only after a good run', () => {
  const state = new AlertState(join(dir(), 'alert-state.json')).load();
  const s = settings();
  const daily = show('news', { expect: { every: 1, unit: 'days' } });
  const t0 = new Date('2026-12-01T08:00:00Z');
  const at = (hours: number) => new Date(t0.getTime() + hours * H);
  const say = (events: ReturnType<typeof evaluateAlerts>) => events.map((e) => e.facts.kind);
  const commit = (events: ReturnType<typeof evaluateAlerts>) => events.forEach((e) => e.commit(state));

  // newly expected: not late at once
  assert.deepEqual(say(evaluateAlerts([daily], {}, state, s, t0)), []);
  assert.deepEqual(say(evaluateAlerts([daily], {}, state, s, at(24 + 4))), [], 'inside the margin');
  const late = evaluateAlerts([daily], {}, state, s, at(24 + 6));
  assert.deepEqual(say(late), ['overdue']);
  assert.equal(late[0]?.facts.never, true);
  assert.deepEqual(say(evaluateAlerts([daily], {}, state, s, at(30))), ['overdue'], 'not committed (not delivered): said again');
  commit(late);
  assert.deepEqual(say(evaluateAlerts([daily], {}, state, s, at(40))), [], 'said once');
  // a good run clears it
  const good = { news: [run(at(41).toISOString(), true)] };
  assert.deepEqual(say(evaluateAlerts([daily], good, state, s, at(42))), []);
  assert.equal(state.alerted('news').overdue, false);
  // failure
  const bad = { news: [run(at(41).toISOString(), true), run(at(43).toISOString(), false, 'no vox')] };
  const failed = evaluateAlerts([daily], bad, state, s, at(44));
  assert.deepEqual(say(failed), ['failed']);
  assert.match(failed[0]?.facts.reason ?? '', /no vox/);
  commit(failed);
  assert.deepEqual(say(evaluateAlerts([daily], bad, state, s, at(45))), []);
  const fixed = { news: [...bad.news, run(at(46).toISOString(), true)] };
  assert.deepEqual(say(evaluateAlerts([daily], fixed, state, s, at(47))), [], 'recovery is off by default');
  assert.equal(state.alerted('news').failed, false);
  // switches and thresholds
  commit(evaluateAlerts([daily], bad, state, s, at(48)));
  const on = settings({ events: { failed: true, overdue: true, recovered: true } });
  assert.deepEqual(say(evaluateAlerts([daily], fixed, state, on, at(49))), ['recovered']);
  const strict = settings({ failAfter: 3 });
  const s2 = new AlertState(join(dir(), 's2.json')).load();
  assert.deepEqual(say(evaluateAlerts([daily], bad, s2, strict, at(44))), []);
  // no expectation, no alarm
  const plain = show('plain');
  assert.deepEqual(say(evaluateAlerts([plain], {}, s2, s, at(24 * 30))), []);
  // the state survives a restart
  const again = new AlertState(join(dir(), 'x.json'));
  again.setAlerted('k', 'overdue', true);
  assert.equal(again.alerted('k').overdue, true);
});

test('expectation: period and margin, and the show health the page shows', () => {
  assert.equal(periodMs({ every: 6, unit: 'hours' }), 6 * H);
  assert.equal(graceMs({ every: 6, unit: 'hours' }), H * 1.2);
  assert.equal(graceMs({ every: 5, unit: 'hours' }), H, 'a fifth of the period');
  assert.equal(graceMs({ every: 1, unit: 'hours' }), H / 2, 'at least 30 minutes');
  assert.equal(graceMs({ every: 4, unit: 'weeks' }), 12 * H, 'at most 12 hours');
  const state = new AlertState(join(dir(), 's.json'));
  const now = new Date('2026-12-04T12:00:00Z');
  const h = healthOf(show('w', { expect: { every: 1, unit: 'weeks' } }), { w: [run('2026-11-20T09:00:00Z', true)] }, state, now);
  assert.equal(h.late, true);
  assert.equal(h.lastSuccess, '2026-11-20T09:00:00Z');
  assert.equal(healthOf(show('q'), {}, state, now).dueAt, null);
});

test('validation of the expectation', () => {
  const base = { schemaVersion: 1, productions: [show('x')] };
  const withExpect = (expect: unknown) => validateConfig({ ...base, productions: [{ ...show('x'), expect }] }).config;
  assert.ok(withExpect({ every: 1, unit: 'days' }));
  assert.equal(withExpect({ every: 0, unit: 'days' }), null);
  assert.equal(withExpect({ every: 1.5, unit: 'days' }), null);
  assert.equal(withExpect({ every: 1, unit: 'months' }), null);
  assert.equal(withExpect({ every: 1, unit: 'days', extra: 1 }), null);
});

let server: RunningServer;
let configPath: string;
let sentMail: any[] = [];
let tgCalls: any[] = [];
before(async () => {
  const fx = makeFixture();
  configPath = join(dir(), 'config.json');
  copyFileSync(fx.config, configPath);
  const deps: NotifyDeps = {
    fetch: (async (url: string, init: any) => {
      tgCalls.push({ url, body: JSON.parse(init.body) });
      return { ok: true, status: 200, json: async () => ({}) } as any;
    }) as unknown as typeof fetch,
    sleep: noSleep,
    mail: async (o, m) => void sentMail.push({ o, m }),
    desktop: () => undefined,
  };
  server = await startServer({ configPath, port: 0, watch: false, notifyDeps: deps, desktopNotice: () => undefined, sealer: fakeSealer });
});
after(async () => {
  await server.close();
});
const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(server.url.replace(/\/$/, '') + path, { method, headers: { 'Content-Type': 'application/json', 'X-G-Producer': '1' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
};

test('server: settings are saved sealed, the test buttons use what is on the page, a late show is reported', async () => {
  const first = await call('GET', '/api/notifications');
  assert.equal(first.body.settings.desktop, true);
  assert.equal(first.body.sealed, true);
  assert.equal(first.body.desktop, true);

  const mine = { ...first.body.settings, installation: 'Radio 1', language: 'it', telegram: { enabled: true, botToken: TOKEN, recipients: [{ chatId: '77', note: 'me' }] }, email: { ...first.body.settings.email, enabled: true, host: 'smtp.example', from: 'g@radio.example', recipients: ['a@example.com'], user: 'u', pass: 'pw-secret-1' } };
  assert.equal((await call('PUT', '/api/notifications', mine)).status, 200);
  const file = readFileSync(join(configPath, '..', 'g-producer-notifications.json'), 'utf8');
  assert.ok(!file.includes(TOKEN) && !file.includes('pw-secret-1'));
  assert.equal((await call('GET', '/api/notifications')).body.settings.telegram.botToken, TOKEN);

  tgCalls = [];
  assert.deepEqual((await call('POST', '/api/notifications/test', { channel: 'telegram', settings: { ...mine, telegram: { ...mine.telegram, botToken: '' } } })).body, { ok: true }, 'an empty secret on the page is the saved one');
  assert.match(tgCalls[0].body.text, /^\[G-Producer · Radio 1\] Messaggio di prova/);
  sentMail = [];
  assert.deepEqual((await call('POST', '/api/notifications/test', { channel: 'email' })).body, { ok: true });
  assert.deepEqual(sentMail[0].m.recipients, ['a@example.com']);
  assert.equal((await call('POST', '/api/notifications/test', { channel: 'desktop' })).body.ok, true);
  assert.deepEqual((await call('POST', '/api/notifications/test', { channel: 'email', settings: { ...mine, email: { ...mine.email, host: '' } } })).body, { ok: false, error: 'no-host' });
  assert.equal((await call('PUT', '/api/notifications', { ...mine, telegram: { ...mine.telegram, botToken: 'bad' } })).status, 400);

  // a show that is expected every hour and never ran: health says so
  const recipes = (await call('GET', '/api/recipes')).body.recipes;
  const target = recipes[0];
  await call('PUT', `/api/recipes/${target.id}`, { ...target, expect: { every: 1, unit: 'hours' } });
  const shows = (await call('GET', '/api/alerts')).body.shows;
  const mineHealth = shows.find((s: any) => s.id === target.id);
  assert.deepEqual(mineHealth.expect, { every: 1, unit: 'hours' });
  assert.equal(mineHealth.late, false);
  assert.ok(mineHealth.dueAt);
  assert.ok(existsSync(join(configPath, '..', 'g-producer-notifications.json')));
});
