// The interface files: three languages with the same keys, every text used exists, strict CSP rules, tip box, time parity.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ERROR_CODES } from '../src/core/errors.ts';
import { formatClock as coreFormat, parseTimeInput as coreParse } from '../src/core/time.ts';
import { formatClock as webFormat, parseTimeInput as webParse } from '../web/time.js';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const read = (p: string): string => readFileSync(join(root, p), 'utf8');
const lang = (code: string): Record<string, string> => JSON.parse(read(`web/i18n/${code}.json`));
const en = lang('en');
const it = lang('it');
const es = lang('es');

test('the three languages have exactly the same keys, and no text is empty', () => {
  assert.deepEqual(Object.keys(it).sort(), Object.keys(en).sort());
  assert.deepEqual(Object.keys(es).sort(), Object.keys(en).sort());
  for (const [name, table] of [['en', en], ['it', it], ['es', es]] as const) {
    for (const [key, value] of Object.entries(table)) assert.ok(value.trim() !== '', `${name}.${key} is empty`);
  }
});

test('placeholders are the same in every language', () => {
  const holes = (s: string): string => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
  for (const key of Object.keys(en)) {
    assert.equal(holes(it[key] as string), holes(en[key] as string), `it.${key}`);
    assert.equal(holes(es[key] as string), holes(en[key] as string), `es.${key}`);
  }
});

test('every text the page uses exists', () => {
  const html = read('web/index.html');
  const js = read('web/app.js') + read('web/wizard.js') + read('web/settings.js');
  const used = new Set<string>();
  for (const m of html.matchAll(/data-i18n(?:-placeholder|-label)?="([^"]+)"/g)) used.add(m[1] as string);
  for (const m of js.matchAll(/\bt\('([\w.-]+)'/g)) used.add(m[1] as string);
  for (const m of js.matchAll(/\['[\w.-]+', '((?:el|opt|run|tl|det|nav|top|help|dlg|msg|tip|app|theme|type)\.[\w.-]+)'/g)) used.add(m[1] as string);
  for (const type of ['opening-bed', 'vox', 'element', 'bed']) {
    used.add(`type.${type}`);
    used.add(`type.${type}.help`);
  }
  for (const key of used) assert.ok(key in en, `missing key ${key}`);
});

test('every error code and every warning has a translation', () => {
  for (const code of ERROR_CODES) assert.ok(`err.${code}` in en, `err.${code}`);
  const sources = [read('src/app/run.ts'), read('src/core/plan.ts')].join('\n');
  const warnings = new Set([...sources.matchAll(/code: '([A-Z_]+)',\s*message/g)].map((m) => m[1] as string));
  assert.ok(warnings.size >= 5);
  for (const code of warnings) assert.ok(`warn.${code}` in en, `warn.${code}`);
});

test('the page follows the strict rules: no inline script or style, no handler attributes, no external address', () => {
  const html = read('web/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'inline script');
  assert.ok(!/<style/i.test(html), 'inline style element');
  assert.ok(!/\sstyle\s*=/i.test(html), 'style attribute');
  assert.ok(!/\son[a-z]+\s*=/i.test(html), 'handler attribute');
  const external = [...html.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(external.filter((u) => !/^https:\/\/onairgarage\.com\//.test(u as string)), []);
  const css = read('web/style.css');
  assert.ok(!/@import|url\(\s*['"]?https?:/i.test(css), 'external css');
  const js = read('web/app.js') + read('web/wizard.js') + read('web/settings.js');
  assert.ok(!/innerHTML|insertAdjacentHTML|eval\(|new Function/.test(js), 'unsafe DOM or code');
});

test('tip box: the three texts and the support page of each language (hub standard section 6)', () => {
  assert.equal(en['tip.text'], 'Useful to you? A coffee for the mechanics is always welcome.');
  assert.equal(en['tip.btn'], 'Tip jar');
  assert.equal(it['tip.text'], 'Ti è utile? Un caffè per i meccanici è sempre ben accetto.');
  assert.equal(it['tip.btn'], 'Salvadanaio');
  assert.equal(es['tip.text'], '¿Te resulta útil? Un café para los mecánicos siempre es bienvenido.');
  assert.equal(es['tip.btn'], 'Hucha');
  assert.equal(en['tip.url'], 'https://onairgarage.com/support/');
  assert.equal(it['tip.url'], 'https://onairgarage.com/it/support/');
  assert.equal(es['tip.url'], 'https://onairgarage.com/es/support/');
  const html = read('web/index.html');
  assert.match(html, /id="tip-btn"[^>]*target="_blank"[^>]*rel="noopener"/);
  assert.match(html, /id="tip-jar-link"[^>]*tabindex="-1"[^>]*aria-hidden="true"/);
  assert.ok(readdirSync(join(root, 'web/assets')).includes('tip-jar-sm.webp'));
  // the card lives in Help & About, like in the other apps, not at the bottom of the main page
  assert.ok(!/<footer/.test(html), 'no footer with the tip box');
  assert.match(html, /<dialog id="settings"[\s\S]*id="pane-help"[\s\S]*class="tip-box"[\s\S]*<\/dialog>/);
});

test('the page time functions give the same answers as the core ones', () => {
  const inputs = ['0', '1500', '1.5', '1.5s', '15s', '01:02.500', '1:02', '1:02:03.250', '0.0005', 'abc', '', '1:75', '-5', '12.', '00:00.000', '99:59.999'];
  for (const input of inputs) assert.equal(webParse(input), coreParse(input), `parse "${input}"`);
  for (const ms of [0, 1, 999, 1000, 62500, 3599999, 3600000, 3723250]) assert.equal(webFormat(ms), coreFormat(ms), `format ${ms}`);
});
