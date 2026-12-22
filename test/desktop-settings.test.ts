import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyUserChanges, DEFAULT_SETTINGS, loadSettings, sanitizeSettings, saveSettings } from '../src/desktop/settings.ts';

test('desktop settings: defaults are the safe ones (nothing starts at login, the window hides in the tray, updates are only checked)', () => {
  assert.equal(DEFAULT_SETTINGS.startAtLogin, false);
  assert.equal(DEFAULT_SETTINGS.keepAwake, false);
  assert.equal(DEFAULT_SETTINGS.closeToTray, true);
  assert.equal(DEFAULT_SETTINGS.checkUpdates, true);
  assert.deepEqual(sanitizeSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(sanitizeSettings('x'), DEFAULT_SETTINGS);
});

test('desktop settings: nonsense is replaced, valid values are kept, sizes are limited', () => {
  const s = sanitizeSettings({ startAtLogin: 'yes', closeToTray: false, language: 'fr', window: { width: 5, height: 99999, x: 10, y: 'a', maximized: true }, update: { skipVersion: '26.12.2', remindUntil: -1 }, lastCheck: { at: 5, ok: true } });
  assert.equal(s.startAtLogin, false);
  assert.equal(s.closeToTray, false);
  assert.equal(s.language, 'en');
  assert.deepEqual(s.window, { width: 640, height: 10000, maximized: true });
  assert.deepEqual(s.update, { skipVersion: '26.12.2' });
  assert.deepEqual(s.lastCheck, { at: 5, ok: true });
});

test('desktop settings: written, read again, and a damaged file gives the defaults', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'g-producer-desktop-'));
  const file = join(dir, 'desktop.json');
  assert.equal((await loadSettings(file)).existed, false);
  const next = applyUserChanges(DEFAULT_SETTINGS, { startAtLogin: true, language: 'it', lastSeenVersion: 'ignored', window: 1 });
  assert.equal(next.startAtLogin, true);
  assert.equal(next.language, 'it');
  assert.equal(next.lastSeenVersion, '', 'the page cannot change what belongs to the shell');
  await saveSettings(file, next);
  const back = await loadSettings(file);
  assert.equal(back.existed, true);
  assert.deepEqual(back.settings, next);
  writeFileSync(file, '{ broken');
  const bad = await loadSettings(file);
  assert.equal(bad.existed, true);
  assert.deepEqual(bad.settings, DEFAULT_SETTINGS);
});

test('the tray box: on by default, switched off by its tick, changeable from the page, same texts in three languages', async () => {
  const { say } = await import('../desktop/messages.ts');
  assert.equal(DEFAULT_SETTINGS.trayNotice, true);
  assert.equal(sanitizeSettings({ trayNotice: false }).trayNotice, false);
  assert.equal(sanitizeSettings({ trayNotice: 'no' }).trayNotice, true);
  assert.equal(applyUserChanges(DEFAULT_SETTINGS, { trayNotice: false }).trayNotice, false);
  for (const l of ['en', 'it', 'es'] as const) assert.ok(say(l, 'notice.dontShow') && say(l, 'notice.dontShow') !== 'notice.dontShow', l);
});
