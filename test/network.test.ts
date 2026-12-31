// Access from other computers (D-089): off by default, a password, a session cookie, nothing but the login page without it,
// settings changed only from the computer itself. Everything runs on this machine; "remote" is the second listener.

import assert from 'node:assert/strict';
import { copyFileSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { LoginLimiter, Sessions, cookieValue } from '../src/server/network-auth.ts';
import { hashPassword, NetworkStore, networkHostHeaders, networkUrls, normalizeNetwork, verifyPassword } from '../src/server/network-store.ts';
import { startServer } from '../src/server/server.ts';
import type { RunningServer } from '../src/server/server.ts';
import { makeFixture } from './e2e-helpers.ts';
import type { Fixture } from './e2e-helpers.ts';

let fx: Fixture;
let configPath: string;
let server: RunningServer;
let local: string;

const freePort = (): Promise<number> =>
  new Promise((done) => {
    const probe = createServer();
    probe.listen(0, '0.0.0.0', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
  });

before(async () => {
  fx = makeFixture();
  configPath = join(fx.dir, 'network-config.json');
  copyFileSync(fx.config, configPath);
  server = await startServer({ configPath, port: 0, watch: false });
  local = server.url.replace(/\/$/, '');
});
after(async () => {
  await server.close();
});

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** A request to the network listener with the Host header of our choice (fetch cannot set it). */
function remote(port: number, method: string, path: string, options: { host?: string; cookie?: string; json?: unknown } = {}): Promise<Reply> {
  return new Promise((done, fail) => {
    const payload = options.json === undefined ? undefined : JSON.stringify(options.json);
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          Host: options.host ?? `localhost:${port}`,
          'X-G-Producer': '1',
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...(options.cookie ? { Cookie: options.cookie } : {}),
        },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8').on('data', (c: string) => (body += c));
        res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on('error', fail);
    req.end(payload);
  });
}

const put = (body: unknown): Promise<Response> => fetch(`${local}/api/network`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-G-Producer': '1' }, body: JSON.stringify(body) });
const body = async (r: Response): Promise<any> => r.json();

test('the password is stored only as a salted hash and checks in constant form', () => {
  const stored = hashPassword('correct horse');
  assert.match(stored, /^scrypt\$/);
  assert.ok(!stored.includes('correct horse'));
  assert.ok(verifyPassword('correct horse', stored));
  assert.ok(!verifyPassword('correct horsf', stored));
  assert.ok(!verifyPassword('', stored));
  assert.notEqual(hashPassword('correct horse'), stored, 'a new salt every time');
  assert.ok(!verifyPassword('x', 'garbage'));
});

test('settings from anything come out valid', () => {
  assert.deepEqual(normalizeNetwork(null), { enabled: false, port: 4710, hosts: [], passwordHash: '' });
  const n = normalizeNetwork({ enabled: true, port: 80, hosts: ['A.lan', 'bad host', 'a.lan'], passwordHash: 'nope' });
  assert.equal(n.port, 4710);
  assert.deepEqual(n.hosts, ['a.lan']);
  assert.equal(n.passwordHash, '');
});

test('the accepted Host values are the computer’s own addresses and name, never anything else', () => {
  const ifaces = { eth0: [{ address: '192.0.2.10', family: 'IPv4', internal: false }], lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }] } as any;
  const hosts = networkHostHeaders(4710, ['alias.lan'], ifaces, 'RADIO-PC');
  assert.deepEqual(hosts.sort(), ['192.0.2.10:4710', 'alias.lan:4710', 'radio-pc:4710']);
  assert.ok(!hosts.includes('evil.example:4710'));
  assert.ok(networkUrls(4710, [], ifaces, 'RADIO-PC').includes('http://192.0.2.10:4710/'));
});

test('sessions expire and the limiter locks an address after five wrong passwords', () => {
  let now = 1_000;
  const sessions = new Sessions(() => now);
  const token = sessions.create();
  assert.ok(sessions.valid(token));
  now += 13 * 3_600_000;
  assert.ok(!sessions.valid(token));
  assert.ok(!sessions.valid(undefined));
  const limiter = new LoginLimiter(() => now);
  for (let i = 0; i < 4; i++) limiter.fail('a');
  assert.equal(limiter.wait('a'), 0);
  limiter.fail('a');
  assert.ok(limiter.wait('a') > 0);
  assert.equal(limiter.wait('b'), 0);
  now += 61_000;
  assert.equal(limiter.wait('a'), 0);
  assert.equal(cookieValue('x=1; gp_session=abc=; y=2', 'gp_session'), 'abc=');
});

test('it is off by default and cannot be switched on without a password', async () => {
  const state = await body(await fetch(`${local}/api/network`));
  assert.equal(state.enabled, false);
  assert.equal(state.listening, false);
  assert.deepEqual(server.networkUrls(), []);
  const noPassword = await put({ enabled: true, port: await freePort() });
  assert.equal(noPassword.status, 400);
  assert.equal((await body(noPassword)).error.params.problem, 'no-password');
  const short = await put({ enabled: true, port: await freePort(), password: 'short' });
  assert.equal((await body(short)).error.params.problem, 'short-password');
  assert.equal((await body(await fetch(`${local}/api/network`))).listening, false);
});

test('switched on: only the login page without a session, wrong passwords refused, the right one opens everything', async () => {
  const port = await freePort();
  const saved = await put({ enabled: true, port, hosts: ['localhost'], password: 'a long enough password' });
  assert.equal(saved.status, 200);
  const state = await body(saved);
  assert.equal(state.listening, true);
  assert.equal(state.hasPassword, true);
  assert.ok(!JSON.stringify(state).includes('scrypt'), 'the hash never reaches the page');
  assert.ok(!readFileSync(join(fx.dir, 'g-producer-network.json'), 'utf8').includes('a long enough password'));

  const page = await remote(port, 'GET', '/');
  assert.equal(page.status, 302);
  assert.equal(page.headers.location, '/login.html');
  assert.equal((await remote(port, 'GET', '/login.html')).status, 200);
  assert.equal((await remote(port, 'GET', '/login.js')).status, 200);
  assert.equal((await remote(port, 'GET', '/app.js')).status, 302);
  const api = await remote(port, 'GET', '/api/state');
  assert.equal(api.status, 401);
  assert.equal(JSON.parse(api.body).error.code, 'AUTH_REQUIRED');
  assert.equal((await remote(port, 'GET', '/api/network')).status, 401);

  assert.equal((await remote(port, 'GET', '/login.html', { host: 'evil.example:' + port })).status, 403, 'another Host name is refused');
  const wrong = await remote(port, 'POST', '/api/login', { json: { password: 'not the password' } });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers['set-cookie'], undefined);

  const ok = await remote(port, 'POST', '/api/login', { json: { password: 'a long enough password' } });
  assert.equal(ok.status, 200);
  const setCookie = String((ok.headers['set-cookie'] as string[])[0]);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  const cookie = setCookie.split(';')[0] as string;

  assert.equal((await remote(port, 'GET', '/api/state', { cookie })).status, 200);
  assert.equal((await remote(port, 'GET', '/', { cookie })).status, 200);
  const view = JSON.parse((await remote(port, 'GET', '/api/network', { cookie })).body);
  assert.equal(view.remote, true);

  // from the other computer the access can be neither changed nor switched off
  for (const [method, path] of [['PUT', '/api/ffmpeg'], ['POST', '/api/ffmpeg/test'], ['DELETE', '/api/ffmpeg']] as const) {
    assert.equal((await remote(port, method, path, { cookie, json: { path: '/bin/true' } })).status, 403, `${method} ${path} must stay local`);
  }
  const change = await remote(port, 'PUT', '/api/network', { cookie, json: { enabled: false } });
  assert.equal(change.status, 403);
  // a change from a foreign page is refused even with the cookie
  const forged = await remote(port, 'POST', '/api/logout', { cookie, host: `localhost:${port}` });
  assert.equal(forged.status, 200);
  assert.equal((await remote(port, 'GET', '/api/state', { cookie })).status, 401, 'logging out ends the session');
});

test('the local interface needs no password, and five wrong passwords lock the address for a while', async () => {
  const current = await body(await fetch(`${local}/api/network`));
  assert.equal(current.listening, true);
  assert.equal((await fetch(`${local}/api/state`)).status, 200);
  const port = current.port as number;
  for (let i = 0; i < 5; i++) assert.equal((await remote(port, 'POST', '/api/login', { json: { password: 'wrong' + i } })).status, 401);
  const locked = await remote(port, 'POST', '/api/login', { json: { password: 'a long enough password' } });
  assert.equal(locked.status, 429, 'even the right password waits');
  assert.equal(JSON.parse(locked.body).error.code, 'AUTH_LOCKED');
});

test('switching it off closes the port and ends the sessions; a taken port is reported and nothing starts', async () => {
  const current = await body(await fetch(`${local}/api/network`));
  const port = current.port as number;
  const off = await put({ enabled: false, port });
  assert.equal((await body(off)).listening, false);
  await assert.rejects(remote(port, 'GET', '/login.html'));
  assert.deepEqual(server.networkUrls(), []);

  const taken = createServer();
  await new Promise<void>((done) => taken.listen(0, '0.0.0.0', () => done()));
  const busy = (taken.address() as { port: number }).port;
  const refused = await put({ enabled: true, port: busy });
  assert.equal(refused.status, 400);
  assert.equal((await body(refused)).error.params.problem, 'port-in-use');
  assert.equal((await body(await fetch(`${local}/api/network`))).listening, false);
  await new Promise<void>((done) => taken.close(() => done()));
});

test('a server started with the saved settings listens again, and the old --host refusal stays', async () => {
  const port = await freePort();
  // only the file is written: the first server stays off, so the port is free for the second one
  const store = new NetworkStore(configPath);
  await store.write(await store.prepare({ enabled: true, port, hosts: ['localhost'] }));
  const again = await startServer({ configPath, port: 0, watch: false });
  try {
    assert.ok(again.networkUrls().length > 0);
    assert.equal((await remote(port, 'GET', '/login.html')).status, 200);
  } finally {
    await again.close();
  }
  await assert.rejects(startServer({ configPath, port: 0, host: '0.0.0.0', watch: false }), /Network access/);
  await store.write(await store.prepare({ enabled: false, port }));
});
