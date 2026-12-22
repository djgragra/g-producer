// Settings: General, Updates, Backup, Help & About (the same tabs, in the same order, as the other OnAir Garage apps).
// Updates and the options of the computer exist only in the desktop app, which gives the page `window.gp`; in a plain browser
// the page shows General, Backup and Help & About only.
import { categoryColor, listCategories } from './categories.js';

const TABS = ['general', 'alerts', 'categories', 'updates', 'backup', 'help'];
const mb = (bytes) => (bytes / 1048576).toFixed(1);

/**
 * ctx: { t, h, $, api, state, toast, reloadRecipes() }
 * Returns { init(), open(tab), refresh() }.
 */
export function createSettings(ctx) {
  const { t, h, $, api, state, toast, zenon, categoryDot, categoriesChanged, alertsChanged } = ctx;
  const gp = window.gp ?? null;
  let desktop = null; // what the shell reports: its settings and the update state
  let upd = null;
  let importMode = 'replace';
  let current = 'general';
  let zdb = null; // the Zenon Media database settings (the password never comes to the page)
  let zdbNote = { text: '', cls: '' };
  let zdbAsked = false;
  let net = null; // the network access settings (the password hash never comes to the page)
  let netNote = { text: '', cls: '' };
  let netAsked = false;

  // ---- tabs ----------------------------------------------------------------------------------------------
  function showTab(name) {
    current = TABS.includes(name) ? name : 'general';
    for (const tab of TABS) {
      $(`pane-${tab}`).hidden = tab !== current;
      const button = $(`tab-${tab}`);
      button.setAttribute('aria-selected', String(tab === current));
      button.tabIndex = tab === current ? 0 : -1;
    }
    render();
  }

  function render() {
    $('tab-updates').hidden = !gp;
    renderCategories();
    renderAlerts();
    renderFfmpeg();
    renderZenon();
    renderNetwork();
    renderInstallation();
    renderGeneral();
    if (gp) renderUpdateBox();
    renderBackup();
    renderHelp();
  }

  // ---- categories: colour, rename, delete (the category itself is the text of a field on each show) --------
  let deleting = null; // name of the category whose "where do the shows go?" question is open
  async function categoryCall(body) {
    categoriesChanged(await api('POST', '/api/categories', body));
    renderCategories();
  }

  function renderCategories() {
    const box = $('categories-box');
    const cats = listCategories(state.recipes);
    const head = [h('h3', { class: 'sub', text: t('cat.title') }), h('p', { class: 'note', text: t('cat.help') })];
    if (cats.length === 0) head.push(h('p', { class: 'note', id: 'cat-empty', text: t('cat.empty') }));
    const parts = [];
    for (const cat of cats) {
      const color = h('input', { type: 'color', class: 'cat-color', value: categoryColor(cat.name, state.colors), 'aria-label': t('cat.color', { name: cat.name }) });
      color.onchange = () => categoryCall({ action: 'color', name: cat.name, color: color.value });
      const reset = h('button', { type: 'button', class: 'cat-reset', text: t('cat.auto'), onclick: () => categoryCall({ action: 'color', name: cat.name, color: null }) });
      const rename = h('button', {
        type: 'button',
        class: 'cat-rename',
        text: t('cat.rename'),
        onclick: async () => {
          const to = window.prompt(t('cat.renamePrompt', { name: cat.name }), cat.name);
          if (to === null || !to.trim() || to.trim() === cat.name) return;
          await categoryCall({ action: 'rename', name: cat.name, to });
        },
      });
      const remove = h('button', { type: 'button', class: 'cat-delete', text: t('cat.delete'), onclick: () => ((deleting = deleting === cat.name ? null : cat.name), renderCategories()) });
      const row = h('li', { class: 'cat-row' }, categoryDot(cat.name), h('strong', { text: cat.name }), h('span', { class: 'note', text: t('cat.shows', { n: cat.count }) }), color, reset, rename, remove);
      parts.push(row);
      if (deleting === cat.name) {
        const where = h('select', { class: 'cat-move', 'aria-label': t('cat.moveTo') }, h('option', { value: '', text: t('cat.none') }), ...cats.filter((c) => c.name !== cat.name).map((c) => h('option', { value: c.name, text: c.name })));
        parts.push(
          h('li', { class: 'cat-row cat-ask' }, h('span', { text: t('cat.deleteAsk', { n: cat.count }) }), where, h('button', { type: 'button', class: 'danger cat-confirm', text: t('cat.deleteConfirm'), onclick: async () => {
            deleting = null;
            await categoryCall({ action: 'delete', name: cat.name, moveTo: where.value });
          } })),
        );
      }
    }
    box.replaceChildren(...head, ...(parts.length ? [h('ul', { class: 'cat-list', id: 'cat-rows' }, ...parts)] : []));
  }

  // ---- alerts: desktop, Telegram, email (the same shape and wording as the other OnAir Garage apps) -----------
  let saveNote = { text: '', cls: '' }; // the result of the last "Save alerts", kept across the redraw
  let alerts = null; // { settings, sealed, retype, fromEnv, desktop } as the server has it; settings is edited in place
  async function loadAlerts() {
    try {
      alerts = await api('GET', '/api/notifications');
    } catch {
      alerts = null;
    }
  }

  /** A password-like field with its show / hide button; it always opens hidden. */
  function secretField(id, label, value, onInput) {
    const input = h('input', { type: 'password', id, value: value ?? '', spellcheck: 'false', autocomplete: 'off' });
    input.oninput = () => onInput(input.value);
    const eye = h('button', { type: 'button', class: 'eye', id: `${id}-eye`, text: t('al.show'), 'aria-pressed': 'false' });
    eye.onclick = () => {
      const shown = input.type === 'text';
      input.type = shown ? 'password' : 'text';
      eye.textContent = shown ? t('al.show') : t('al.hide');
      eye.setAttribute('aria-pressed', String(!shown));
    };
    return h('div', { class: 'field' }, h('label', { for: id, text: label }), h('div', { class: 'row nowrap' }, input, eye));
  }

  function renderAlerts() {
    const box = $('alerts-box');
    const parts = [h('h3', { class: 'sub', text: t('al.title') }), h('p', { class: 'note', text: t('al.help') })];
    if (!alerts) {
      box.replaceChildren(...parts, h('p', { class: 'note', text: t('al.loading') }));
      return;
    }
    const a = alerts.settings;
    const check = (id, label, get, set, hint) => {
      const input = h('input', { type: 'checkbox', id, checked: !!get() });
      input.onchange = () => set(input.checked);
      return h('label', { class: 'check', for: id }, input, hint ? h('span', {}, h('strong', { text: label }), h('small', { text: hint })) : label);
    };
    const text = (id, label, get, set, extra = {}) => {
      const input = h('input', { type: 'text', id, value: get() ?? '', spellcheck: 'false', ...extra });
      input.oninput = () => set(input.value);
      return h('div', { class: 'field' }, h('label', { for: id, text: label }), input);
    };
    const result = (id) => h('span', { id, class: 'al-result', role: 'status' });
    const test = (channel, out) =>
      h('button', {
        type: 'button',
        id: `al-${channel}-test`,
        text: t('al.test'),
        onclick: async () => {
          out.className = 'al-result';
          out.textContent = t('al.testing');
          try {
            const r = await api('POST', '/api/notifications/test', { channel, settings: a });
            out.textContent = r.ok ? t('al.testOk') : t('al.testFail', { error: errorText(r.error) });
            out.className = `al-result ${r.ok ? 'ok' : 'bad'}`;
          } catch (error) {
            out.textContent = t('al.testFail', { error: error.message });
            out.className = 'al-result bad';
          }
        },
      });
    const errorText = (code) => (t(`al.err.${code}`) !== `al.err.${code}` ? t(`al.err.${code}`) : code);

    if (alerts.retype.length) parts.push(h('p', { class: 'banner', id: 'al-retype', text: t('al.retype', { list: alerts.retype.map((s) => t(`al.secret.${s}`)).join(', ') }) }));
    parts.push(h('p', { class: 'note', id: 'al-sealed', text: alerts.sealed ? t('al.sealed') : t('al.notSealed') }));
    if (alerts.fromEnv.length) parts.push(h('p', { class: 'note', text: t('al.fromEnv') }));

    parts.push(
      h('h4', { class: 'sub', text: t('al.events') }),
      check('al-ev-failed', t('al.evFailed'), () => a.events.failed, (v) => (a.events.failed = v)),
      check('al-ev-overdue', t('al.evOverdue'), () => a.events.overdue, (v) => (a.events.overdue = v), t('al.evOverdueHint')),
      check('al-ev-recovered', t('al.evRecovered'), () => a.events.recovered, (v) => (a.events.recovered = v)),
    );
    const failAfter = h('input', { type: 'number', id: 'al-failAfter', min: '1', max: '20', step: '1', value: String(a.failAfter) });
    failAfter.oninput = () => (a.failAfter = Math.max(1, Math.min(20, Math.floor(Number(failAfter.value)) || 1)));
    parts.push(h('div', { class: 'field' }, h('label', { for: 'al-failAfter', text: t('al.failAfter') }), failAfter));

    if (alerts.desktop) parts.push(check('al-desktop', t('al.desktop'), () => a.desktop, (v) => (a.desktop = v)));

    // Telegram
    const tgOut = result('al-tg-result');
    const rows = h('div', { class: 'al-rows', id: 'al-tg-rows' });
    const drawRecipients = () => {
      rows.replaceChildren(
        ...a.telegram.recipients.map((r, i) => {
          const chat = h('input', { type: 'text', id: `al-tg-chat-${i}`, value: r.chatId, placeholder: t('al.chatId'), 'aria-label': t('al.chatId'), spellcheck: 'false' });
          chat.oninput = () => (r.chatId = chat.value.trim());
          const note = h('input', { type: 'text', id: `al-tg-note-${i}`, value: r.note, placeholder: t('al.note'), 'aria-label': t('al.note'), maxlength: '60' });
          note.oninput = () => (r.note = note.value);
          return h('div', { class: 'row nowrap' }, chat, note, h('button', { type: 'button', id: `al-tg-del-${i}`, text: t('al.remove'), onclick: () => (a.telegram.recipients.splice(i, 1), drawRecipients()) }));
        }),
      );
    };
    drawRecipients();
    parts.push(
      h('h4', { class: 'sub', text: t('al.telegram') }),
      check('al-tg-enabled', t('al.enable'), () => a.telegram.enabled, (v) => (a.telegram.enabled = v)),
      secretField('al-tg-token', t('al.botToken'), a.telegram.botToken, (v) => (a.telegram.botToken = v.trim())),
      h('p', { class: 'note', text: t('al.telegramHelp') }),
      rows,
      h('div', { class: 'row' }, h('button', { type: 'button', id: 'al-tg-add', text: t('al.addRecipient'), onclick: () => (a.telegram.recipients.push({ chatId: '', note: '' }), drawRecipients()) }), test('telegram', tgOut), tgOut),
    );

    // email
    const emOut = result('al-em-result');
    const num = h('input', { type: 'number', id: 'al-em-port', min: '1', max: '65535', value: String(a.email.port) });
    num.oninput = () => (a.email.port = Math.floor(Number(num.value)) || 587);
    const recipients = h('textarea', { id: 'al-em-to', rows: '2', spellcheck: 'false' });
    recipients.value = a.email.recipients.join('\n');
    recipients.oninput = () => (a.email.recipients = recipients.value.split(/[\s,;]+/).filter(Boolean));
    parts.push(
      h('h4', { class: 'sub', text: t('al.email') }),
      check('al-em-enabled', t('al.enable'), () => a.email.enabled, (v) => (a.email.enabled = v)),
      h('div', { class: 'grid2' },
        text('al-em-host', t('al.host'), () => a.email.host, (v) => (a.email.host = v.trim())),
        h('div', { class: 'field' }, h('label', { for: 'al-em-port', text: t('al.port') }), num),
        text('al-em-user', t('al.user'), () => a.email.user, (v) => (a.email.user = v.trim())),
        secretField('al-em-pass', t('al.password'), a.email.pass, (v) => (a.email.pass = v)),
        text('al-em-from', t('al.from'), () => a.email.from, (v) => (a.email.from = v.trim())),
      ),
      check('al-em-secure', t('al.secure'), () => a.email.secure, (v) => (a.email.secure = v), t('al.secureHint')),
      check('al-em-self', t('al.selfSigned'), () => a.email.allowSelfSigned, (v) => (a.email.allowSelfSigned = v)),
      h('div', { class: 'field' }, h('label', { for: 'al-em-to', text: t('al.recipients') }), recipients, h('small', { text: t('al.recipientsHint') })),
      h('div', { class: 'row' }, test('email', emOut), emOut),
    );
    if (alerts.desktop) {
      const dOut = result('al-desktop-result');
      parts.push(h('div', { class: 'row' }, test('desktop', dOut), dOut));
    }

    const saveOut = result('al-save-result');
    saveOut.textContent = saveNote.text;
    saveOut.className = `al-result ${saveNote.cls}`;
    parts.push(
      h('div', { class: 'row' },
        h('button', {
          type: 'button',
          id: 'al-save',
          class: 'primary',
          text: t('al.save'),
          onclick: async () => {
            try {
              alerts = await api('PUT', '/api/notifications', { ...a, language: state.lang });
              saveNote = { text: t('al.saved'), cls: 'ok' };
              alertsChanged?.();
              renderAlerts();
            } catch (error) {
              const info = error.info?.params;
              saveNote = { text: t('al.saveFail', { error: info?.problem ? `${info.channel}: ${errorText(info.problem)}` : error.message }), cls: 'bad' };
              saveOut.textContent = saveNote.text;
              saveOut.className = 'al-result bad';
            }
          },
        }),
        saveOut,
      ),
    );
    box.replaceChildren(...parts);
  }

  // ---- ffmpeg: which one to use (the system may find an old one first) -----------------------------------
  function renderFfmpeg() {
    const box = $('ffmpeg-box');
    box.replaceChildren(h('h3', { class: 'sub', text: t('set.ffmpeg') }), h('p', { class: 'note', text: t('set.ffmpegHelp') }), ctx.ffmpeg.box(renderFfmpeg));
  }


  // ---- Zenon Media database: the stored points (Cut In, Cut Out, Mix) and the name, read only ------------------
  async function loadZenonDb() {
    zdb = await api('GET', '/api/zenon/db').catch(() => null);
    renderZenon();
  }

  function zenonDbBox() {
    const box = h('div', { class: 'zdb', id: 'zdb-box' });
    box.append(h('h4', { class: 'sub', text: t('zdb.title') }), h('p', { class: 'note', text: t('zdb.help') }));
    if (!zdb) return box.append(h('p', { class: 'note', text: t('al.loading') })), box;
    const d = { enabled: zdb.enabled, server: zdb.server, port: zdb.port, instance: zdb.instance, database: zdb.database, user: zdb.user, password: '', encrypt: zdb.encrypt };
    const out = h('span', { id: 'zdb-result', class: 'al-result', role: 'status' });
    out.textContent = zdbNote.text;
    out.className = `al-result ${zdbNote.cls}`;
    const say = (text, cls) => {
      zdbNote = { text, cls };
      out.textContent = text;
      out.className = `al-result ${cls}`;
    };
    const field = (id, label, get, set, extra = {}) => {
      const input = h('input', { type: 'text', id, value: String(get() ?? ''), spellcheck: 'false', autocomplete: 'off', ...extra });
      input.oninput = () => set(input.value);
      return h('div', { class: 'field' }, h('label', { for: id, text: label }), input);
    };
    const failText = (r) => {
      const known = r.reason && t(`zdb.err.${r.reason}`) !== `zdb.err.${r.reason}` ? t(`zdb.err.${r.reason}`, { server: `${d.server}:${d.port}`, database: d.database }) : '';
      return known || r.message || t('zdb.err.other');
    };
    const pass = h('input', { type: 'password', id: 'zdb-password', value: '', spellcheck: 'false', autocomplete: 'new-password', placeholder: zdb.hasPassword ? t('zdb.passwordSaved') : '' });
    pass.oninput = () => (d.password = pass.value);
    const enabled = h('input', { type: 'checkbox', id: 'zdb-enabled', checked: d.enabled });
    enabled.onchange = () => (d.enabled = enabled.checked);
    const encrypt = h('input', { type: 'checkbox', id: 'zdb-encrypt', checked: d.encrypt });
    encrypt.onchange = () => (d.encrypt = encrypt.checked);
    if (zdb.retype) box.append(h('p', { class: 'banner', id: 'zdb-retype', text: t('zdb.retype') }));
    box.append(
      h('p', { class: 'note', id: 'zdb-sealed', text: zdb.fromEnv ? t('zdb.fromEnv') : zdb.sealed ? t('al.sealed') : t('al.notSealed') }),
      h('label', { class: 'check', for: 'zdb-enabled' }, enabled, t('zdb.enable')),
      h('div', { class: 'row' }, field('zdb-server', t('zdb.server'), () => d.server, (v) => (d.server = v.trim()), { placeholder: t('zdb.serverHint') }), field('zdb-port', t('zdb.port'), () => d.port, (v) => (d.port = Math.floor(Number(v)) || 1433), { inputmode: 'numeric' })),
      h('div', { class: 'row' }, field('zdb-database', t('zdb.database'), () => d.database, (v) => (d.database = v.trim())), field('zdb-instance', t('zdb.instance'), () => d.instance, (v) => (d.instance = v.trim()), { placeholder: t('zdb.instanceHint') })),
      h('div', { class: 'row' }, field('zdb-user', t('zdb.user'), () => d.user, (v) => (d.user = v.trim())), h('div', { class: 'field' }, h('label', { for: 'zdb-password', text: t('zdb.password') }), pass)),
      h('label', { class: 'check', for: 'zdb-encrypt' }, encrypt, h('span', {}, h('strong', { text: t('zdb.encrypt') }), h('small', { text: t('zdb.encryptHint') }))),
      h('p', { class: 'note', text: t('zdb.readOnly') }),
      h('div', { class: 'row' },
        h('button', {
          type: 'button',
          id: 'zdb-test',
          text: t('zdb.test'),
          onclick: async () => {
            say(t('zdb.testing'), '');
            try {
              const r = await api('POST', '/api/zenon/db/test', d);
              say(r.ok ? t('zdb.testOk', { ms: r.ms }) : t('zdb.testFail', { error: failText(r) }), r.ok ? 'ok' : 'bad');
            } catch (error) {
              say(t('zdb.testFail', { error: error.message }), 'bad');
            }
          },
        }),
        h('button', {
          type: 'button',
          id: 'zdb-save',
          class: 'primary',
          text: t('zdb.save'),
          onclick: async () => {
            try {
              zdb = await api('PUT', '/api/zenon/db', d);
              zdbNote = { text: t('zdb.saved'), cls: 'ok' };
              zenon.changed();
              renderZenon();
            } catch (error) {
              const problem = error.info?.params?.problem;
              say(t('zdb.saveFail', { error: problem && t(`zdb.problem.${problem}`) !== `zdb.problem.${problem}` ? t(`zdb.problem.${problem}`) : error.message }), 'bad');
            }
          },
        }),
        h('button', {
          type: 'button',
          id: 'zdb-clear',
          text: t('zdb.clear'),
          onclick: async () => {
            zdb = await api('DELETE', '/api/zenon/db');
            zdbNote = { text: t('zdb.cleared'), cls: 'ok' };
            zenon.changed();
            renderZenon();
          },
        }),
        out,
      ),
    );
    return box;
  }

  // ---- network access: other computers of the local network, off by default (D-089) ---------------------------
  async function loadNetwork() {
    net = await api('GET', '/api/network').catch(() => null);
    renderNetwork();
  }

  /** One address with its two helpers: copy it, or save a shortcut file to put on the other computer's desktop. */
  function netUrlItem(url) {
    const done = h('span', { class: 'al-result ok', role: 'status' });
    const copy = h('button', {
      type: 'button',
      class: 'net-copy',
      text: t('net.copy'),
      onclick: async () => {
        try {
          await navigator.clipboard.writeText(url);
          done.textContent = t('net.copied');
        } catch {
          done.textContent = '';
        }
      },
    });
    const save = h('button', {
      type: 'button',
      class: 'net-shortcut',
      text: t('net.shortcut'),
      onclick: () => {
        const blob = new Blob([`[InternetShortcut]\r\nURL=${url}\r\n`], { type: 'text/plain' });
        const link = h('a', { href: URL.createObjectURL(blob), download: 'G-Producer.url' });
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      },
    });
    return h('li', {}, h('code', { text: url }), ' ', copy, ' ', save, ' ', done);
  }

  function renderNetwork() {
    const box = $('network-box');
    if (!netAsked) {
      netAsked = true;
      loadNetwork();
    }
    const parts = [h('h3', { class: 'sub', text: t('net.title') }), h('p', { class: 'note', text: t('net.help') })];
    if (!net) return box.replaceChildren(...parts, h('p', { class: 'note', text: t('al.loading') }));
    if (net.remote) {
      parts.push(
        h('p', { class: 'note', id: 'net-remote', text: t('net.remoteOnly') }),
        h('button', {
          type: 'button',
          id: 'net-logout',
          text: t('net.logout'),
          onclick: async () => {
            await api('POST', '/api/logout').catch(() => undefined);
            location.href = '/login.html';
          },
        }),
      );
      return box.replaceChildren(...parts);
    }
    const d = { enabled: net.enabled, port: net.port, hosts: net.hosts.join(', '), password: '' };
    const out = h('span', { id: 'net-result', class: `al-result ${netNote.cls}`, role: 'status' });
    out.textContent = netNote.text;
    const say = (text, cls) => {
      netNote = { text, cls };
      out.textContent = text;
      out.className = `al-result ${cls}`;
    };
    const enabled = h('input', { type: 'checkbox', id: 'net-enabled', checked: d.enabled });
    enabled.addEventListener('change', () => (d.enabled = enabled.checked));
    const pass = h('input', { type: 'password', id: 'net-password', value: '', spellcheck: 'false', autocomplete: 'new-password', placeholder: net.hasPassword ? t('net.passwordSaved') : t('net.passwordHint') });
    pass.addEventListener('input', () => (d.password = pass.value));
    const field = (id, label, get, set, attrs = {}) => {
      const input = h('input', { type: 'text', id, value: String(get()), spellcheck: 'false', ...attrs });
      input.addEventListener('input', () => set(input.value));
      return h('div', { class: 'field' }, h('label', { for: id, text: label }), input);
    };
    parts.push(
      h('p', { class: 'banner', id: 'net-warning', text: t('net.warning') }),
      h('label', { class: 'check', for: 'net-enabled' }, enabled, t('net.enable')),
      h('div', { class: 'row' }, field('net-port', t('net.port'), () => d.port, (v) => (d.port = Math.floor(Number(v)) || 4710), { inputmode: 'numeric' }), h('div', { class: 'field' }, h('label', { for: 'net-password', text: t('net.password') }), pass)),
      field('net-hosts', t('net.hosts'), () => d.hosts, (v) => (d.hosts = v), { placeholder: t('net.hostsHint') }),
      h(
        'div',
        { class: 'row' },
        h('button', {
          type: 'button',
          id: 'net-save',
          class: 'primary',
          text: t('net.save'),
          onclick: async () => {
            try {
              net = await api('PUT', '/api/network', { enabled: d.enabled, port: d.port, hosts: d.hosts.split(/[,\s]+/).filter(Boolean), password: d.password });
              netNote = { text: t('net.saved'), cls: 'ok' };
              renderNetwork();
            } catch (error) {
              const problem = error.info?.params?.problem;
              const known = problem && t(`net.problem.${problem}`) !== `net.problem.${problem}` ? t(`net.problem.${problem}`, { min: error.info.params.min ?? 8, port: error.info.params.port ?? d.port }) : error.message;
              say(t('net.saveFail', { error: known }), 'bad');
            }
          },
        }),
        out,
      ),
    );
    if (net.listening) {
      parts.push(h('p', { class: 'note', text: t('net.addresses') }), h('ul', { id: 'net-urls', class: 'net-urls' }, ...net.urls.map((u) => netUrlItem(u))), h('p', { class: 'note', text: t('net.firewall') }));
    } else if (net.enabled) {
      parts.push(h('p', { class: 'banner', id: 'net-off', text: t('net.notListening') }));
    }
    box.replaceChildren(...parts);
  }

  // ---- Zenon: where its audio is (works in the desktop app and in a browser) -----------------------------
  function renderZenon() {
    const box = $('zenon-box');
    const current = state.info?.zenon ?? null;
    const done = () => {
      zenon.changed();
      renderZenon();
    };
    const parts = [h('h3', { class: 'sub', text: t('set.zenon') }), h('p', { class: 'note', text: t('set.zenonHelp') }), zenon.rootBox(current?.root ?? null, done)];
    if (current) {
      if (!zdbAsked) {
        zdbAsked = true;
        loadZenonDb();
      }
      parts.push(zenonDbBox());
      parts.push(
        h('button', {
          type: 'button',
          id: 'zenon-remove',
          text: t('set.zenonRemove'),
          onclick: async () => {
            const result = await api('DELETE', '/api/zenon');
            state.info.zenon = result.zenon;
            done();
          },
        }),
      );
    }
    box.replaceChildren(...parts);
  }

  // ---- general -------------------------------------------------------------------------------------------
  // ---- the name of this installation: in General, as in every OnAir Garage app (it is kept with the alert settings) ----
  function renderInstallation() {
    const box = $('installation-box');
    box.replaceChildren();
    if (!alerts) return;
    const input = h('input', { type: 'text', id: 'set-installation', value: alerts.settings.installation ?? '', maxlength: '40', spellcheck: 'false', placeholder: t('al.installationHint') });
    const note = h('span', { class: 'note', id: 'set-installation-result', role: 'status' });
    input.onchange = async () => {
      try {
        alerts.settings.installation = input.value.trim();
        alerts = await api('PUT', '/api/notifications', { ...alerts.settings, language: state.lang });
        note.textContent = t('al.saved');
      } catch (error) {
        note.textContent = error.message;
      }
    };
    box.append(h('div', { class: 'field' }, h('label', { for: 'set-installation', text: t('al.installation') }), input, note));
  }

  function renderGeneral() {
    const box = $('desktop-box');
    box.replaceChildren();
    if (!gp || !desktop) return void box.append(h('p', { class: 'note', text: t('gen.browserNote') }));
    const s = desktop.settings;
    const option = (key, id, label) => {
      const input = h('input', { type: 'checkbox', id, checked: !!s[key] });
      input.onchange = async () => {
        const saved = await gp.setSettings({ [key]: input.checked });
        desktop.settings = saved;
      };
      return h('label', { class: 'check', for: id }, input, label);
    };
    box.append(
      h('h3', { class: 'sub', text: t('gen.computer') }),
      option('startAtLogin', 'set-startAtLogin', t('gen.startAtLogin')),
      option('closeToTray', 'set-closeToTray', t('gen.closeToTray')),
      option('trayNotice', 'set-trayNotice', t('gen.trayNotice')),
      option('keepAwake', 'set-keepAwake', t('gen.keepAwake')),
    );
  }

  // ---- updates -------------------------------------------------------------------------------------------
  const when = (ms) => new Date(ms).toLocaleString(state.lang);

  function lastCheckText() {
    const c = upd?.lastCheck;
    if (!c) return `${t('upd.last')}: ${t('upd.never')}`;
    return `${t('upd.last')}: ${c.ok ? t('upd.lastOk', { when: when(c.at) }) : t('upd.lastFail', { when: when(c.at), error: c.error ?? '' })}`;
  }

  /** The same states in the banner (compact) and in Settings: available, downloading, ready, error. */
  function updateView(compact) {
    const box = h('div', { class: 'upd' });
    if (!upd) return box;
    const buttons = h('div', { class: 'row' });
    if (upd.phase === 'available') {
      box.append(h('p', {}, h('strong', { text: t('upd.available', { latest: upd.latest, current: upd.current }) })));
      if (upd.notes && !compact) box.append(h('p', { class: 'note notes', text: upd.notes }));
      if (!upd.hasInstaller) box.append(h('p', { class: 'note', text: t('upd.noInstaller') }));
      buttons.append(
        h('button', { type: 'button', class: 'primary', 'data-act': 'download', text: t('upd.download'), disabled: !upd.hasInstaller, onclick: () => run('download') }),
        h('button', { type: 'button', 'data-act': 'later', text: t('upd.later'), onclick: () => run('remind') }),
        h('button', { type: 'button', 'data-act': 'skip', text: t('upd.skip'), onclick: () => run('skip') }),
        h('button', { type: 'button', 'data-act': 'notes', text: t('upd.notes'), onclick: () => gp.openExternal(upd.pageUrl) }),
      );
    } else if (upd.phase === 'downloading') {
      const p = upd.progress ?? { received: 0, total: 0 };
      const percent = p.total ? Math.min(100, Math.round((p.received / p.total) * 100)) : 0;
      box.append(h('p', { text: t('upd.downloading', { percent, done: mb(p.received), total: p.total ? mb(p.total) : '?' }) }), h('progress', { max: 100, value: percent, 'aria-label': t('upd.downloading', { percent, done: mb(p.received), total: p.total ? mb(p.total) : '?' }) }));
      buttons.append(h('button', { type: 'button', 'data-act': 'cancel', text: t('upd.cancel'), onclick: () => run('cancel') }));
    } else if (upd.phase === 'ready') {
      box.append(h('p', {}, h('strong', { text: t('upd.ready') })));
      buttons.append(h('button', { type: 'button', class: 'primary', 'data-act': 'install', text: t('upd.install'), onclick: install }));
    } else if (upd.phase === 'error') {
      box.append(h('p', { class: 'bad', text: t('upd.error', { error: upd.error ?? '' }) }));
      buttons.append(h('button', { type: 'button', 'data-act': 'retry', text: t('upd.retry'), onclick: () => run('download') }));
    }
    if (buttons.childNodes.length) box.append(buttons);
    return box;
  }

  function renderUpdateBox() {
    const box = $('update-box');
    box.replaceChildren();
    if (!gp || !desktop) return;
    const enable = h('input', { type: 'checkbox', id: 'set-checkUpdates', checked: !!desktop.settings.checkUpdates });
    enable.onchange = async () => {
      desktop.settings = await gp.setSettings({ checkUpdates: enable.checked });
    };
    box.append(h('label', { class: 'check', for: 'set-checkUpdates' }, enable, t('upd.check')));
    if (upd && upd.phase === 'idle') box.append(h('p', { class: 'note', text: upd.lastCheck?.ok ? t('upd.upToDate', { current: upd.current }) : '' }));
    box.append(updateView(false), h('p', { class: 'note', id: 'upd-last', text: lastCheckText() }));
    const now = h('button', { type: 'button', id: 'upd-check-now', text: t('upd.checkNow'), disabled: upd?.phase === 'downloading', onclick: async () => {
      now.disabled = true;
      upd = await gp.update.check();
      renderAfterUpdate();
    } });
    box.append(h('div', { class: 'row' }, now));
  }

  function renderBanner() {
    const banner = $('update-banner');
    const show = gp && upd && (upd.banner || upd.phase === 'downloading' || upd.phase === 'ready' || upd.phase === 'error');
    banner.hidden = !show;
    banner.replaceChildren();
    if (show) banner.append(updateView(true));
  }

  function renderAfterUpdate() {
    renderBanner();
    if ($('settings').open) renderUpdateBox();
  }

  async function run(action) {
    const calls = { download: () => gp.update.download(), remind: () => gp.update.remind(), skip: () => gp.update.skip(), cancel: async () => (await gp.update.cancel(), gp.update.state()) };
    upd = (await calls[action]()) ?? upd;
    renderAfterUpdate();
  }

  async function install() {
    let answer = await gp.update.install(false);
    if (!answer.ok && answer.reason === 'confirm') {
      if (!window.confirm(t('upd.confirm'))) return;
      answer = await gp.update.install(true);
    }
    if (!answer.ok) {
      if (answer.reason === 'busy') toast(t('upd.busy'));
      return;
    }
    if (answer.hint === 'mac') toast(t('upd.hintMac'));
    else if (answer.hint === 'linux') toast(t('upd.hintLinux'));
  }

  // ---- backup --------------------------------------------------------------------------------------------
  function renderBackup() {
    const box = $('backup-box');
    box.replaceChildren();
    const mode = (value, label) => {
      const id = `bk-mode-${value}`;
      const radio = h('input', { type: 'radio', name: 'bk-mode', id, value, checked: importMode === value });
      radio.onchange = () => (importMode = value);
      return h('label', { class: 'check', for: id }, radio, label);
    };
    const file = h('input', { type: 'file', id: 'bk-file', accept: '.json,application/json', hidden: true });
    file.onchange = async () => {
      const chosen = file.files?.[0];
      file.value = '';
      if (!chosen) return;
      if (chosen.size > 5_000_000) return void toast(t('bk.tooBig'));
      await doImport(await chosen.text());
    };
    box.append(
      h('h3', { class: 'sub', text: t('bk.title') }),
      h('p', { class: 'note', text: t('bk.note') }),
      h('div', { class: 'row' },
        h('button', { type: 'button', id: 'bk-export', text: t('bk.export'), onclick: doExport }),
        h('button', { type: 'button', id: 'bk-import', text: t('bk.import'), onclick: async () => {
          if (gp) {
            const picked = await gp.openText();
            if (!picked) return;
            if (picked.tooBig) return void toast(t('bk.tooBig'));
            await doImport(picked.text);
          } else file.click();
        } }),
      ),
      h('fieldset', { class: 'modes' }, h('legend', { text: t('bk.mode') }), mode('replace', t('bk.replace')), mode('add', t('bk.add'))),
      h('p', { class: 'note', text: t('bk.noSecrets') }),
      file,
    );
  }

  async function doExport() {
    const { name, file } = await api('GET', '/api/backup');
    const text = `${JSON.stringify(file, null, 2)}\n`;
    if (gp) {
      const result = await gp.saveText(name, text);
      if (result?.ok) toast(t('bk.exported'));
      return;
    }
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = h('a', { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast(t('bk.exported'));
  }

  async function doImport(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return void toast(t('bk.invalid'));
    }
    if (importMode === 'replace' && !window.confirm(t('bk.confirmReplace'))) return;
    const result = await api('POST', '/api/backup/import', { file: parsed, mode: importMode });
    if (!result.ok) return void toast(t(result.reason === 'foreign' ? 'bk.foreign' : 'bk.invalid'));
    await ctx.reloadRecipes();
    toast(importMode === 'add' ? t('bk.addedN', { n: result.added }) : t('bk.imported', { n: result.recipes.length }));
  }

  // ---- help & about --------------------------------------------------------------------------------------
  function clientSupportInfo() {
    const i = state.info;
    return [`G-Producer ${i.version}`, `System: ${i.platform}`, `Node: ${i.node}`, `ffmpeg: ${i.ffmpeg.ok ? i.ffmpeg.version : 'not found'}`, `Language: ${state.lang}`, `Contracts: ${i.contracts.join(',')}`].join('\n');
  }

  // the manual of this version, in the language of the page, as a PDF in the release (the same three languages as the app)
  const manualUrl = (version) => `https://github.com/djgragra/g-producer/releases/download/v${version}/G-Producer-Manual-${String(state.lang).toUpperCase()}-${version}.pdf`;

  function renderHelp() {
    const i = state.info;
    if (!i) return;
    const body = $('help-body');
    body.replaceChildren(
      h('dl', {},
        h('dt', { text: t('app.name') }), h('dd', { text: t('app.tagline') }),
        h('dt', { text: t('help.version') }), h('dd', { text: i.version }),
        h('dt', { text: t('help.system') }), h('dd', { text: `${i.platform} · Node ${i.node}${desktop ? ` · Electron ${desktop.electron}` : ''}` }),
        h('dt', { text: t('help.ffmpeg') }), h('dd', { text: i.ffmpeg.ok ? i.ffmpeg.version : t('help.ffmpegMissing') }),
        h('dt', { text: t('help.licence') }), h('dd', { text: t('help.licenceValue') }),
        h('dt', { text: t('help.credits') }), h('dd', { text: t('help.creditsText') }),
        h('dt', { text: t('help.links') }),
        h('dd', {},
          h('a', { href: 'https://onairgarage.com/tools/g-producer/', target: '_blank', rel: 'noopener', text: t('help.tool') }), ' · ',
          h('a', { href: 'https://github.com/djgragra/g-producer/releases', target: '_blank', rel: 'noopener', text: t('help.releases') }), ' · ',
          h('a', { href: manualUrl(i.version), target: '_blank', rel: 'noopener', text: t('help.manual') }), ' · ',
          h('a', { href: 'mailto:hello@onairgarage.com', text: 'hello@onairgarage.com' })),
        h('dt', { text: t('help.privacy') }), h('dd', { text: t('help.privacyText') }),
        h('dt', { text: t('help.signingTitle') }), h('dd', { text: t('help.signing') }),
      ),
    );
    $('help-logs').hidden = !gp;
    $('help-check').hidden = !gp;
  }

  // ---- what's new, after an update (desktop) -----------------------------------------------------------
  function showWhatsNew(info) {
    $('whatsnew-title').textContent = t('upd.whatsNew', { version: info.version });
    $('whatsnew-list').replaceChildren(...info.bullets.map((b) => h('li', { text: b })));
    const dialog = $('whatsnew');
    $('whatsnew-close').onclick = () => dialog.close();
    dialog.addEventListener('close', () => gp.ackWhatsNew(), { once: true });
    dialog.showModal();
  }

  // ---- wiring -------------------------------------------------------------------------------------------
  async function init() {
    for (const tab of TABS) $(`tab-${tab}`).onclick = () => showTab(tab);
    $('settings-tabs').addEventListener('keydown', (event) => {
      const visible = TABS.filter((tab) => !$(`tab-${tab}`).hidden);
      const at = visible.indexOf(current);
      const next = event.key === 'ArrowRight' ? visible[(at + 1) % visible.length] : event.key === 'ArrowLeft' ? visible[(at - 1 + visible.length) % visible.length] : null;
      if (!next) return;
      event.preventDefault();
      showTab(next);
      $(`tab-${next}`).focus();
    });
    $('settings-btn').onclick = () => open('general');
    $('settings-close').onclick = () => $('settings').close();
    $('help-copy').onclick = async () => {
      try {
        await navigator.clipboard.writeText(gp ? await gp.supportInfo() : clientSupportInfo());
        toast(t('help.copiedSupport'));
      } catch {
        /* nothing to do */
      }
    };
    $('help-logs').onclick = () => gp?.openLogs();
    $('help-check').onclick = async () => {
      $('help-check').disabled = true;
      try {
        upd = await gp.update.check();
        renderAfterUpdate();
        showTab('updates');
      } finally {
        $('help-check').disabled = false;
      }
    };
    if (!gp) return;
    desktop = await gp.state();
    upd = desktop.update;
    gp.onSettings?.((next) => {
      desktop.settings = next;
      const box = $('set-trayNotice');
      if (box) box.checked = !!next.trayNotice;
    });
    gp.update.onState((next) => {
      upd = next;
      renderAfterUpdate();
    });
    renderBanner();
    if (desktop.whatsNew) showWhatsNew(desktop.whatsNew);
  }

  async function open(tab = 'general') {
    $('settings').showModal();
    showTab(tab);
    await loadAlerts();
    if ($('settings').open) {
      renderAlerts();
      renderInstallation();
    }
  }

  return {
    init,
    open,
    /** Called when the language changes: redraw what is on screen and the banner. */
    refresh() {
      renderBanner();
      if ($('settings').open) render();
    },
  };
}
