// "New show": a guided way to make a show in three steps (what, files or Zenon IDs, where it goes).
// It builds an ordinary recipe and hands it to the page; no audio logic lives here either (lengths come from the server).
// The list of parts is free: a template is only a starting point, and parts can be added, moved, removed or changed.

import { formatClock } from './time.js';

const TEMPLATES = [
  { id: 'custom', parts: [] },
  { id: 'jingle-voice', parts: ['opening-bed', 'vox'] },
  { id: 'bulletin', parts: ['opening-bed', 'vox', 'element'] },
  { id: 'voice-bed', parts: ['bed', 'vox'] },
];

const TYPES = ['opening-bed', 'vox', 'element', 'bed'];
const PART_LABEL = { 'opening-bed': 'wiz.file.opening', vox: 'wiz.file.vox', element: 'wiz.file.element', bed: 'wiz.file.bed' };
const PART_HELP = { 'opening-bed': 'wiz.help.opening', vox: 'wiz.help.vox', element: 'wiz.help.element', bed: 'wiz.help.bed' };

const slugify = (text) =>
  String(text)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'show';

/**
 * ctx: { t, h, $, api, pickFile, pickFiles, pickSave, baseName, uniqueId, create(recipe), zenon }
 * Returns { open() }.
 */
export function createWizard(ctx) {
  const { t, h, $, api, pickFile, pickFiles, pickSave, baseName, zenon } = ctx;
  const dialog = $('wizard');
  const body = $('wiz-body');
  let step = 1;
  let data = null;

  // a part: its type, where its audio comes from ('file' or 'zenon'), the file, the typed Zenon ID and what the server found for it
  const part = (type) => ({ type, src: zenon.root() && type !== 'vox' ? 'zenon' : 'file', file: '', id: '', zen: null }); // with Zenon Media set up, a jingle, bed or element starts as a Zenon Media ID (the voice is a file that changes at every run)
  const fresh = () => ({ template: 'custom', name: '', rows: [], output: '', outputId: '', outputTo: zenon.root() ? 'zenon' : 'file', auto: true, busy: false, error: '' });
  const rows = () => data.rows;
  const isZenon = (row) => row.src === 'zenon';
  const voiceRow = () => rows().find((row) => row.type === 'vox' && !isZenon(row)) ?? null;
  /** What a new part is most likely to be: the opening first, then the voice, then closing elements. */
  const nextType = () => (rows().length === 0 ? 'opening-bed' : rows().some((row) => row.type === 'vox') ? 'element' : 'vox');

  const ready = (row) => (isZenon(row) ? row.zen?.exists === true : row.file.trim() !== '');
  const canNext = () => {
    if (step === 1) return data.name.trim() !== '';
    if (step === 2) return rows().length > 0 && rows().every(ready);
    return true;
  };

  function renderSteps() {
    const names = ['wiz.step1', 'wiz.step2', 'wiz.step3'];
    const list = $('wiz-steps');
    list.replaceChildren(
      ...names.map((key, i) => h('li', { class: i + 1 === step ? 'current' : i + 1 < step ? 'done' : '', 'aria-current': i + 1 === step ? 'step' : undefined }, h('span', { class: 'n', text: String(i + 1) }), h('span', { text: t(key) }))),
    );
  }

  function renderFooter() {
    $('wiz-back').hidden = step === 1;
    $('wiz-next').hidden = step === 3;
    $('wiz-create').hidden = step !== 3;
    $('wiz-next').disabled = !canNext() || data.busy;
    $('wiz-create').disabled = data.busy;
    $('wiz-error').textContent = data.error;
    $('wiz-error').hidden = data.error === '';
  }

  function stepOne() {
    const name = h('input', { type: 'text', id: 'wiz-name', value: data.name, placeholder: t('wiz.namePlaceholder'), spellcheck: 'false' });
    name.oninput = () => {
      data.name = name.value;
      renderFooter();
    };
    const cards = TEMPLATES.map((tpl) => {
      const id = `wiz-tpl-${tpl.id}`;
      const radio = h('input', { type: 'radio', name: 'wiz-template', id, value: tpl.id, checked: data.template === tpl.id });
      radio.onchange = () => {
        data.template = tpl.id;
        data.rows = tpl.parts.map(part);
        render();
      };
      const lane = h('span', { class: 'wiz-lane' }, (tpl.parts.length > 0 ? tpl.parts : ['custom']).map((type) => h('i', { class: `wiz-seg t-${type}` })));
      return h('label', { class: `choice tpl${data.template === tpl.id ? ' on' : ''}`, for: id }, radio, h('span', { class: 'tpl-text' }, h('strong', { text: t(`wiz.tpl.${tpl.id}`) }), h('small', { text: t(`wiz.tpl.${tpl.id}.help`) })), lane);
    });
    body.replaceChildren(h('label', { class: 'field', for: 'wiz-name' }, h('span', { text: t('wiz.name') })), name, h('h3', { class: 'sub', text: t('wiz.what') }), h('div', { class: 'choices one' }, cards));
    name.focus();
  }

  /** The real paths of the files dropped on the page; in a plain browser a page only gets names, so there are none. */
  const droppedPaths = (event) => [...(event.dataTransfer?.files ?? [])].map((f) => window.gp?.pathForFile?.(f) ?? f.path ?? '').filter(Boolean);
  const hasFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files');
  /** Make `node` accept dropped files: onPaths(paths) gets the real paths. */
  function dropTarget(node, onPaths) {
    node.addEventListener('dragover', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      node.classList.add('drop');
    });
    node.addEventListener('dragleave', () => node.classList.remove('drop'));
    node.addEventListener('drop', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      node.classList.remove('drop');
      const paths = droppedPaths(event);
      if (paths.length === 0) {
        data.error = t('wiz.dropNoPath');
        renderFooter();
        return;
      }
      data.error = '';
      onPaths(paths);
    });
  }

  function addRow(type, file = '') {
    const row = part(type);
    row.file = file;
    if (file) row.src = 'file'; // a file dropped or chosen is a file
    rows().push(row);
    return row;
  }

  function move(i, by) {
    const j = i + by;
    if (j < 0 || j >= rows().length) return;
    [rows()[i], rows()[j]] = [rows()[j], rows()[i]];
    render();
  }

  function stepTwo() {
    const list = rows().map((row, i) => {
      const type = row.type;
      const choice = (value, label) => {
        const on = (value === 'zenon') === isZenon(row);
        const button = h('button', { type: 'button', class: `seg${on ? ' on' : ''}`, 'aria-pressed': String(on), id: `wiz-src-${value}-${i}`, text: label });
        button.onclick = () => {
          if (on) return;
          row.src = value;
          render();
        };
        return button;
      };
      const kind = h('select', { id: `wiz-type-${i}`, 'aria-label': t('el.type') }, TYPES.map((value) => h('option', { value, text: t(`type.${value}`), selected: value === type })));
      kind.onchange = () => {
        row.type = kind.value;
        render();
      };
      const tools = h('span', { class: 'wiz-tools' },
        h('button', { type: 'button', class: 'icon', id: `wiz-up-${i}`, text: '↑', title: t('el.up'), 'aria-label': t('el.up'), disabled: i === 0, onclick: () => move(i, -1) }),
        h('button', { type: 'button', class: 'icon', id: `wiz-down-${i}`, text: '↓', title: t('el.down'), 'aria-label': t('el.down'), disabled: i === rows().length - 1, onclick: () => move(i, 1) }),
        h('button', { type: 'button', class: 'icon', id: `wiz-remove-${i}`, text: '✕', title: t('el.remove'), 'aria-label': t('el.remove'), onclick: () => {
          rows().splice(i, 1);
          render();
        } }),
      );
      const withZenon = Boolean(zenon.root()) || isZenon(row); // Zenon is optional: offered only once it is switched on in Settings
      const source = withZenon ? h('div', { class: 'seg-row', role: 'group', 'aria-label': t('el.source') }, ...(zenon.root() ? [choice('zenon', t('el.srcZenon')), choice('file', t('el.srcFile'))] : [choice('file', t('el.srcFile')), choice('zenon', t('el.srcZenon'))])) : null;
      const head = h('div', { class: 'wiz-row-main' }, h('div', { class: 'wiz-head' }, kind, tools), h('small', { text: t(PART_HELP[type]) }), source);
      const chip = h('span', { class: `chip t-${type}`, text: String(i + 1) });
      let box;
      if (isZenon(row)) {
        box = h('div', { class: 'wiz-row', id: `wiz-row-${i}` }, chip, head, zenonFields(row, i));
      } else {
        const input = h('input', { type: 'text', id: `wiz-file-${i}`, value: row.file, spellcheck: 'false', placeholder: t('wiz.fileHere'), 'aria-label': t(PART_LABEL[type]) });
        input.oninput = () => {
          row.file = input.value;
          renderFooter();
        };
        const browse = h('button', {
          type: 'button',
          id: `wiz-browse-${i}`,
          text: t('el.browse'),
          onclick: async () => {
            const picked = await pickFile(row.file || null);
            if (picked) {
              row.file = picked;
              input.value = picked;
              renderFooter();
            }
          },
        });
        head.append(h('div', { class: 'row nowrap' }, input, browse));
        box = h('div', { class: 'wiz-row', id: `wiz-row-${i}` }, chip, head);
      }
      // a file dropped on a part is that part's file; more files than one add parts after it
      dropTarget(box, (paths) => {
        if (isZenon(row)) row.src = 'file';
        row.file = paths[0];
        paths.slice(1).forEach((path, k) => rows().splice(i + 1 + k, 0, Object.assign(part(rows().some((r) => r.type === 'vox') ? 'element' : 'vox'), { file: path })));
        render();
      });
      return box;
    });

    const add = h('button', { type: 'button', id: 'wiz-add', text: t('wiz.add'), onclick: () => {
      addRow(nextType());
      render();
    } });
    const addFiles = h('button', { type: 'button', id: 'wiz-add-files', text: t('wiz.addFiles'), onclick: async () => {
      const picked = await pickFiles(rows().at(-1)?.file || null);
      if (picked.length === 0) return;
      for (const file of picked) addRow(nextType(), file);
      render();
    } });
    const zone = h('div', { class: 'wiz-drop', id: 'wiz-drop' }, h('div', { class: 'row' }, add, addFiles), h('small', { text: t('wiz.dropHint') }));
    dropTarget(zone, (paths) => {
      for (const path of paths) addRow(nextType(), path);
      render();
    });
    body.replaceChildren(
      h('p', { class: 'note', text: t('wiz.files.intro') }),
      ...(zenon.root() ? [h('p', { class: 'note', text: t('wiz.files.zenonHint') })] : []),
      rows().length === 0 ? h('p', { class: 'note empty', id: 'wiz-empty', text: t('wiz.empty') }) : null,
      ...list,
      zone,
    );
  }

  /** The ID field of a Zenon part, what was found for it and, until the archive folder is known, the question for it. */
  function zenonFields(row, i) {
    const status = h('small', { class: 'measured', role: 'status', id: `wiz-zstatus-${i}` });
    const show = () => {
      const info = row.zen;
      status.className = 'measured';
      if (!zenon.root()) status.textContent = t('zenon.noRoot');
      else if (row.id === '') status.textContent = t('zenon.type');
      else if (!info) status.textContent = '';
      else if (!info.valid) status.textContent = t('zenon.badId');
      else {
        status.textContent = info.exists ? `${t('zenon.found')}: ${info.path}${info.durationMs ? ` (${formatClock(info.durationMs)})` : ''}` : `${t('zenon.notFound')}: ${info.path}`;
        if (!info.exists) status.className = 'measured warn';
      }
    };
    const input = h('input', { type: 'text', id: `wiz-zid-${i}`, inputmode: 'numeric', autocomplete: 'off', spellcheck: 'false', maxlength: '10', value: row.id, placeholder: t('zenon.placeholder'), 'aria-label': t('zenon.id') });
    let timer = null;
    const look = async () => {
      row.zen = row.id === '' || !zenon.root() ? null : await zenon.lookup(row.id).catch(() => null);
      show();
      renderFooter();
    };
    input.oninput = () => {
      input.value = input.value.replace(/[^0-9]/g, '');
      row.id = input.value;
      row.zen = null;
      show();
      renderFooter();
      clearTimeout(timer);
      timer = setTimeout(look, 400);
    };
    show();
    if (row.id !== '' && !row.zen) look();
    const nodes = [h('div', { class: 'row nowrap' }, input), status];
    if (!zenon.root()) nodes.push(zenon.rootBox(null, () => render()));
    return h('div', { class: 'wiz-row-main' }, nodes);
  }

  /** The output as a Zenon Media ID: the item must already exist and be a WAV (its file is the one replaced). */
  function zenonOutput() {
    const status = h('small', { id: 'wiz-zout-status', class: 'note', role: 'status' });
    let timer = 0;
    const say = (key, values, warn) => {
      status.textContent = t(key, values);
      status.className = warn ? 'note warn' : 'note';
    };
    const look = async () => {
      const id = data.outputId;
      if (!id) return say('det.outputZenonHint');
      const info = await zenon.lookup(id).catch(() => null);
      if (data.outputId !== id) return undefined; // typed on meanwhile
      if (!info || info.valid === false) return say('det.outputZenonBad', {}, true);
      if (!info.exists) return say('det.outputZenonMissing', {}, true);
      if (!/\.wav$/i.test(info.path)) return say('det.outputZenonFormat', { ext: info.path.split('.').pop().toUpperCase() }, true);
      return say('det.outputZenonFound', { path: info.path });
    };
    const input = h('input', { type: 'text', id: 'wiz-output-id', inputmode: 'numeric', autocomplete: 'off', spellcheck: 'false', maxlength: '10', value: data.outputId, placeholder: t('zenon.placeholder'), 'aria-label': t('zenon.id') });
    input.oninput = () => {
      input.value = input.value.replace(/[^0-9]/g, '');
      data.outputId = input.value;
      clearTimeout(timer);
      timer = setTimeout(look, 400);
    };
    look();
    return [input, status];
  }

  /** The output as a file: a folder and a name; it does not have to exist yet. */
  function fileOutput() {
    const out = h('input', { type: 'text', id: 'wiz-output', value: data.output, spellcheck: 'false', placeholder: t('wiz.outputPlaceholder') });
    out.oninput = () => (data.output = out.value);
    const browse = h('button', { type: 'button', text: t('el.browse'), id: 'wiz-output-browse', onclick: async () => {
      // "Save as": a folder and a name; the file does not have to exist yet
      const picked = await pickSave(data.output.trim() || null, `${slugify(data.name)}.wav`);
      if (picked) {
        out.value = picked;
        data.output = picked;
      }
    } });
    return [h('div', { class: 'row nowrap' }, out, browse), h('small', { class: 'note', text: t('wiz.outputHint') })];
  }

  function stepThree() {
    const auto = h('input', { type: 'checkbox', id: 'wiz-auto', checked: data.auto });
    auto.onchange = () => (data.auto = auto.checked);
    const voice = voiceRow();
    // with Zenon Media set up, the ID is the first choice and a file the second
    const withZenon = Boolean(zenon.root());
    const toZenon = withZenon && data.outputTo === 'zenon';
    const choice = (value, label) => h('button', { type: 'button', class: `seg${data.outputTo === value ? ' on' : ''}`, 'aria-pressed': String(data.outputTo === value), id: `wiz-out-${value}`, text: label, onclick: () => {
      data.outputTo = value;
      render();
    } });
    body.replaceChildren(
      h('label', { class: 'field', for: toZenon ? 'wiz-output-id' : 'wiz-output' }, h('span', { text: t('wiz.output') })),
      ...(withZenon ? [h('div', { class: 'seg-row', role: 'group', 'aria-label': t('wiz.output') }, choice('zenon', t('el.srcZenon')), choice('file', t('el.srcFile')))] : []),
      ...(toZenon ? zenonOutput() : fileOutput()),
      ...(voice ? [h('label', { class: 'check switch wiz-auto', for: 'wiz-auto' }, auto, h('span', {}, h('strong', { text: t('wiz.auto') }), h('small', { text: t('wiz.autoHint', { file: baseName(voice.file) }) })))] : []),
      h('div', { class: 'wiz-summary' }, h('h3', { class: 'sub', text: t('wiz.summary') }), h('ul', {}, rows().map((row) => h('li', {}, h('span', { class: `chip t-${row.type}`, text: t(`type.${row.type}`).split(' (')[0] }), ` ${isZenon(row) ? `Zenon ${row.id}` : baseName(row.file)}`)))),
    );
  }

  function render() {
    renderSteps();
    $('wiz-count').textContent = t('wiz.stepOf', { n: step, total: 3 });
    if (step === 1) stepOne();
    else if (step === 2) stepTwo();
    else stepThree();
    renderFooter();
  }

  /** The length of a file (the server measures it); a hand-off point needs one. */
  async function lengthOf(path) {
    const info = await api('GET', `/api/waveform?bins=50&path=${encodeURIComponent(path)}`);
    return info.durationMs;
  }

  async function build() {
    const elements = [];
    let voiceCount = 0;
    let voiceEntry = null;
    for (const row of rows()) {
      const type = row.type;
      if (isZenon(row)) {
        // an element chosen by its Zenon ID: no file and no slot; a voice is measured, a bed repeats, an opening or jingle
        // needs its hand-off point (the length of the file the server found)
        const ref = { source: zenon.root()?.name ?? 'zenon', item: row.id };
        if (type === 'vox') {
          voiceCount++;
          elements.push({ type, ref });
        } else if (type === 'bed') {
          elements.push({ type, ref, loop: true });
        } else if (row.zen?.db?.found && row.zen.db.points?.cutOutMs) {
          elements.push({ type, ref }); // the points stored in Zenon Media apply: none are written into the show
        } else {
          const length = await lengthOf(row.zen.path);
          elements.push({ type, ref, points: { cutOutMs: type === 'opening-bed' ? Math.min(length, 6000) : length } });
        }
        continue;
      }
      const media = row.file.trim();
      if (type === 'vox') {
        const slot = voiceCount === 0 ? 'voice' : `voice${voiceCount + 1}`;
        voiceCount++;
        elements.push({ type, media, slot });
        voiceEntry ??= { path: media, slot };
      } else if (type === 'bed') {
        elements.push({ type, media, loop: true });
      } else {
        const length = await lengthOf(media);
        // the opening hands over a few seconds in (the owner moves it on the timeline); a jingle plays to its end
        elements.push({ type, media, points: { cutOutMs: type === 'opening-bed' ? Math.min(length, 6000) : length } });
      }
    }
    const recipe = { id: ctx.uniqueId(slugify(data.name)), name: data.name.trim(), elements };
    if (zenon.root() && data.outputTo === 'zenon') {
      if (data.outputId) recipe.output = { item: data.outputId };
    } else if (data.output.trim()) recipe.output = { path: data.output.trim() };
    if (data.auto && voiceEntry) recipe.trigger = { watch: [voiceEntry], start: 'any' };
    return recipe;
  }

  async function finish() {
    data.busy = true;
    data.error = '';
    renderFooter();
    try {
      const recipe = await build();
      dialog.close();
      await ctx.create(recipe);
    } catch (error) {
      data.error = t('wiz.readFail', { detail: error?.info ? ctx.describeError(error.info) : String(error?.message ?? error) });
    } finally {
      data.busy = false;
      if (dialog.open) renderFooter();
    }
  }

  $('wiz-next').onclick = () => {
    if (!canNext()) return;
    step++;
    data.error = '';
    render();
  };
  $('wiz-back').onclick = () => {
    step--;
    data.error = '';
    render();
  };
  $('wiz-create').onclick = finish;
  $('wiz-cancel').onclick = () => dialog.close();

  return {
    open() {
      data = fresh();
      step = 1;
      render();
      dialog.showModal();
    },
  };
}
