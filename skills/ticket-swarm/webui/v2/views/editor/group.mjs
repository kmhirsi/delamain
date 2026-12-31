import { wordsOf } from './api.mjs';
import { isRemotePage } from '../../shell/device.mjs';
import { banner } from '../../shell/banner.mjs';
import { h, icon } from '../../shell/dom.mjs';
import { editorLink } from '../../shell/file-viewer.mjs';
import { orb } from '../../shell/marks.mjs';
import { petOpen } from '../../shell/pet-ask.mjs';
import { aroundPanel, knownFile } from './around.mjs';
import { askAbout, changeWithAgent } from './change.mjs';
import { formatDoc, problemsOf } from './checks.mjs';
import { docAt, isDirty, keepMine, leftToChoose, mergeDoc, saveDoc, takeDisk, uriOf } from './docs.mjs';
import { engine } from './engine.mjs';
import { countsOf, gutter, readBase } from './gutter.mjs';
import { keysOf } from './keys.mjs';
import { openServers, rowOf, serverNote } from './servers.mjs';
import { settings } from './settings.mjs';

const WIDE = 900;
const NAMES = { 'utf-8': 'UTF-8', 'utf-16le': 'UTF-16 LE', 'utf-16be': 'UTF-16 BE', 'windows-1252': 'Western' };
const baseOf = (file) => file.split('/').at(-1);
const away = () => isRemotePage(globalThis.location);

const button = (content, words, run, props = {}) => {
  const el = h('button', { type: 'button', title: words, ...props }, ...[content].flat());
  if (!el.querySelector('span') && !el.textContent.trim()) {
    el.setAttribute('aria-label', words);
  }
  el.addEventListener('click', run);
  return el;
};

const optionsNow = (narrow) => {
  const now = settings();
  return {
    minimap: { enabled: now.minimap && !narrow },
    wordWrap: now.wrap || narrow ? 'on' : 'off',
    folding: !narrow,
    glyphMargin: !narrow,
    lineNumbersMinChars: narrow ? 2 : 4,
    lineDecorationsWidth: narrow ? 6 : 12,
  };
};

const shared = (monaco) => ({
  theme: 'delamain',
  editContext: false,
  automaticLayout: true,
  fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--mono').trim(),
  fontSize: 13,
  lineHeight: 20,
  scrollBeyondLastLine: false,
  smoothScrolling: true,
  fixedOverflowWidgets: true,
  stickyScroll: { enabled: true, maxLineCount: 4 },
  guides: { indentation: true, bracketPairs: 'active' },
  bracketPairColorization: { enabled: true },
  padding: { top: 6, bottom: 6 },
  renderWhitespace: 'selection',
  cursorSmoothCaretAnimation: 'off',
  linkedEditing: true,
  inlayHints: { enabled: 'off' },
  lightbulb: { enabled: monaco.editor.ShowLightbulbIconMode.On },
  quickSuggestions: { other: true, comments: false, strings: false },
  suggest: { showWords: true, showInlineDetails: true },
  hover: { above: true, delay: 250 },
  ariaLabel: 'File',
});

const orbsOf = (doc) =>
  (doc?.editors ?? []).map(({ chat, name, model }) =>
    button(
      orb({ model, role: 'coder', size: 16, act: 'writing' }),
      `${name || 'A chat'} works on this file. Open the chat`,
      (e) => {
        e.stopPropagation();
        petOpen(chat);
      },
      { class: 'ghost ed-orb' },
    ),
  );

const note = (tone, title, text, ...buttons) =>
  banner(tone, title, text ?? [], h('span', { class: 'ed-note-acts' }, ...buttons), {
    class: 'banner ed-note',
    role: tone === 'red' ? 'alert' : 'status',
  });

export function makeGroup(id, host) {
  const tabs = h('div', { class: 'ed-tabs', role: 'tablist', 'aria-label': 'Open files' });
  const acts = h('div', { class: 'ed-acts' });
  const path = h('nav', { class: 'ed-path', 'aria-label': 'Where the file is' });
  const notes = h('div', { class: 'ed-notes' });
  const code = h('div', { class: 'ed-code' });
  const diffSeat = h('div', { class: 'ed-code', hidden: true });
  const other = h('div', { class: 'ed-other', hidden: true });
  const stage = h('div', { class: 'ed-stage' }, code, diffSeat, other);
  const foot = h('footer', { class: 'ed-foot' });
  const el = h(
    'section',
    { class: 'ed-group', 'data-id': id, 'aria-label': 'File panel' },
    h('header', { class: 'ed-head' }, tabs, acts),
    path,
    notes,
    h('div', { class: 'ed-body' }, stage),
    foot,
  );
  const views = new Map();
  const state = {
    group: null,
    editor: null,
    diff: null,
    gutter: null,
    shown: null,
    mode: 'code',
    around: false,
    note: '',
  };
  let making = null;

  const docNow = () => docAt(state.group?.at ?? '');
  const say = (words) => {
    state.note = words;
    drawNotes();
  };

  const trusted = async () => {
    const doc = docNow();
    if (doc?.trust === 'yes') {
      return true;
    }
    state.asked = true;
    drawNotes();
    return false;
  };

  const addActions = (monaco, editor) => {
    const { KeyMod: mod, KeyCode: key } = monaco;
    const add = (name, label, keys, run, menu = null) =>
      editor.addAction({
        id: `delamain.${name}`,
        label,
        keybindings: keys,
        ...(menu ? { contextMenuGroupId: menu[0], contextMenuOrder: menu[1] } : {}),
        run: () => run(),
      });
    add('save', 'Save', [mod.CtrlCmd | key.KeyS], () => void save());
    add('saveAll', 'Save all', [mod.CtrlCmd | mod.Alt | key.KeyS], () => void host.saveAll());
    add('format', 'Format the file', [mod.Shift | mod.Alt | key.KeyF], () => void format(), ['1_modification', 1]);
    add('change', 'Change with an agent', [mod.CtrlCmd | key.KeyI], () => change(monaco), ['0_agent', 1]);
    add('ask', 'Ask an agent about this', [mod.CtrlCmd | key.KeyL], () => askAbout(editor, docNow()), ['0_agent', 2]);
    add('map', 'Show on the map', [], () => host.showOnMap(state.group.at, wordNow()), ['navigation', 9]);
    add('around', 'Uses of this file', [], () => toggleAround(), ['navigation', 10]);
    add('next', 'Next change since the last commit', [mod.Alt | key.F5], () => state.gutter.next());
    add('compare', 'Compare with the last commit', [], () => void setMode('commit'), ['2_git', 1]);
    add('close', 'Close the file', [mod.Alt | key.KeyW], () => host.close(id, state.group.at));
    add('split', 'Split to the side', [mod.CtrlCmd | key.Backslash], () => host.split(id, state.group.at, 'right'));
  };

  const wordNow = () => state.editor?.getModel()?.getWordAtPosition(state.editor.getPosition())?.word ?? null;

  const change = (monaco) => {
    const doc = docNow();
    if (doc.readOnly) {
      say(doc.readOnly);
      return;
    }
    changeWithAgent(monaco, state.editor, doc, { trusted, say });
  };

  const make = async () => {
    const monaco = await engine();
    const editor = monaco.editor.create(code, { ...shared(monaco), model: null, ...optionsNow(narrow()) });
    state.editor = editor;
    state.gutter = gutter(monaco, editor, { docNow, drawn: drawPath });
    addActions(monaco, editor);
    editor.onDidFocusEditorWidget(() => host.focus(id));
    editor.onDidChangeCursorPosition(() => drawFoot(monaco));
    editor.onDidLayoutChange(({ width }) => editor.updateOptions({ stickyScroll: { enabled: width > 300 } }));
    return monaco;
  };
  const ready = () => {
    making ??= make();
    return making;
  };
  const narrow = () => el.clientWidth > 0 && el.clientWidth < 420;

  async function save(options) {
    const doc = docNow();
    if (!doc?.model) {
      return;
    }
    state.note = '';
    try {
      await saveDoc(doc, options);
    } catch (error) {
      say(wordsOf(error));
    }
    host.keep(doc.path);
  }

  async function format() {
    const doc = docNow();
    if (doc?.tools?.formatter && !doc.tools.formatter.on) {
      await trusted();
      return;
    }
    try {
      const answer = await formatDoc(doc);
      say(answer.skipped === 'ignored' ? `The settings of ${answer.by} leave this file out.` : '');
    } catch (error) {
      say(wordsOf(error));
    }
  }

  async function setMode(mode) {
    state.mode = state.mode === mode ? 'code' : mode;
    await showStage();
    draw();
  }

  const toggleAround = () => {
    state.around = !state.around;
    drawAround();
    drawPath();
  };

  const showDiff = async (monaco, doc) => {
    const old = state.mode === 'disk' ? doc.disk?.text : await readBase(doc);
    if (typeof old !== 'string') {
      say(state.mode === 'disk' ? '' : 'Git has no earlier version of this file.');
      state.mode = 'code';
      return false;
    }
    if (!state.diff) {
      state.diff = monaco.editor.createDiffEditor(diffSeat, {
        ...shared(monaco),
        originalEditable: false,
        renderSideBySide: true,
        renderSideBySideInlineBreakpoint: 760,
        hideUnchangedRegions: { enabled: true },
        diffWordWrap: 'off',
      });
      addActions(monaco, state.diff.getModifiedEditor());
      state.diff.getModifiedEditor().onDidFocusEditorWidget(() => host.focus(id));
    }
    const uri = uriOf(monaco, `${id}/${doc.path}`, 'before');
    const before = monaco.editor.getModel(uri) ?? monaco.editor.createModel('', doc.model.getLanguageId(), uri);
    before.setValue(old);
    state.diff.setModel({ original: before, modified: doc.model });
    state.diff.updateOptions({ readOnly: Boolean(doc.readOnly) });
    return true;
  };

  const words = (text, ...more) => {
    other.replaceChildren(h('p', {}, text), ...more.filter(Boolean));
  };

  const showOther = (doc) => {
    const link = away() ? null : editorLink(host.root(), doc.path);
    const out = link ? h('a', { class: 'button', href: link }, icon('external'), 'Open in your editor') : null;
    if (doc.kind === 'picture') {
      const src = `/pet/raw?${new URLSearchParams({ path: doc.path })}`;
      other.replaceChildren(h('img', { src, alt: doc.path }));
    } else if (doc.kind === 'reading') {
      words('Reading the file…');
    } else if (doc.kind === 'failed') {
      words(
        doc.error,
        button('Read again', 'Read again', () => void host.open(doc.path)),
      );
    } else if (doc.kind === 'large') {
      words(`This file is ${Math.round(doc.size / 1024 / 1024)} MB, which is too large to open here.`, out);
    } else {
      words('This file is not text, so it is not shown here.', out);
    }
  };

  const keepView = () => {
    if (state.shown && state.editor?.getModel()) {
      views.set(state.shown, state.editor.saveViewState());
    }
  };

  async function showStage() {
    const { at } = state.group;
    const doc = docNow();
    if (state.shown !== at) {
      keepView();
    }
    if (!doc?.model) {
      state.shown = null;
      state.editor?.setModel(null);
      code.hidden = true;
      diffSeat.hidden = true;
      other.hidden = false;
      showOther(doc ?? { kind: 'reading', path: at });
      return;
    }
    const monaco = await ready();
    if (state.group.at !== at || !doc.model || doc.model.isDisposed()) {
      return;
    }
    const diffing = state.mode !== 'code' && (await showDiff(monaco, doc));
    other.hidden = true;
    code.hidden = diffing;
    diffSeat.hidden = !diffing;
    if (state.editor.getModel() !== doc.model) {
      state.editor.setModel(doc.model);
      if (views.has(at)) {
        state.editor.restoreViewState(views.get(at));
      }
      state.shown = at;
    }
    state.editor.updateOptions({ readOnly: Boolean(doc.readOnly), readOnlyMessage: { value: doc.readOnly ?? '' } });
    drawFoot(monaco);
  }

  function drawTabs() {
    const { group } = state;
    tabs.replaceChildren(
      ...group.tabs.map((tab) => {
        const doc = docAt(tab.path);
        const on = tab.path === group.at;
        const face = h(
          'button',
          { type: 'button', class: 'ghost', role: 'tab', 'aria-selected': String(on), title: tab.path },
          doc?.readOnly ? icon('lock') : null,
          h('span', {}, baseOf(tab.path)),
        );
        const dirty = doc && isDirty(doc);
        const shut = button(
          dirty ? h('i', { class: 'ed-dot' }) : icon('close'),
          dirty ? `Close ${baseOf(tab.path)}. Your unsaved work is kept` : `Close ${baseOf(tab.path)}`,
          () => host.close(id, tab.path),
          { class: 'ghost ed-shut' },
        );
        const wrap = h(
          'div',
          {
            class: 'ed-tab',
            draggable: 'true',
            'data-path': tab.path,
            'data-peek': tab.peek,
            'data-on': on,
            'data-dirty': Boolean(dirty),
            'data-warn': Boolean(doc?.disk || doc?.gone),
          },
          face,
          ...orbsOf(doc),
          shut,
        );
        face.addEventListener('click', () => host.show(id, tab.path));
        wrap.addEventListener('dblclick', () => host.keep(tab.path));
        wrap.addEventListener('auxclick', (e) => {
          if (e.button === 1) {
            e.preventDefault();
            host.close(id, tab.path);
          }
        });
        wrap.addEventListener('dragstart', (e) => host.drag(e, id, tab.path));
        return wrap;
      }),
    );
    tabs.querySelector('[data-on]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    acts.replaceChildren(
      button(icon('dock'), keysOf('Split to the side (Ctrl+\\)'), () => host.split(id, group.at, 'right'), {
        class: 'ghost ed-wide-only',
      }),
    );
  }

  function drawPath() {
    const doc = docNow();
    const { at } = state.group;
    const counts = doc?.model ? countsOf(doc) : { added: 0, removed: 0 };
    const changed = counts.added + counts.removed > 0;
    const steps = at
      .split('/')
      .flatMap((step, i, all) => [i > 0 ? h('i', {}, '›') : null, h(i === all.length - 1 ? 'b' : 'span', {}, step)]);
    const compare = state.mode === 'commit' ? 'Back to the file' : 'Compare with the last commit';
    path.replaceChildren(
      h('span', { class: 'ed-steps', title: at }, ...steps.filter(Boolean)),
      changed || state.mode === 'commit'
        ? button(
            [
              icon('changes'),
              h('span', { class: 'ck-add' }, `+${counts.added}`),
              h('span', { class: 'ck-del' }, `−${counts.removed}`),
            ],
            compare,
            () => void setMode('commit'),
            {
              class: 'ghost toggle ed-mini',
              'aria-label': `+${counts.added} −${counts.removed}. ${compare}`,
              'aria-pressed': String(state.mode === 'commit'),
            },
          )
        : '',
      knownFile(at)
        ? button(icon('structure'), 'Show on the map', () => host.showOnMap(at, null), { class: 'ghost ed-mini' })
        : '',
      button([icon('layers')], 'Uses and findings of this file', toggleAround, {
        class: 'ghost toggle ed-mini',
        'aria-pressed': String(state.around),
      }),
      doc?.model && !doc.readOnly
        ? button(
            [icon('spark')],
            keysOf('Change the selected lines with an agent (Ctrl+I)'),
            () => void engine().then(change),
            {
              class: 'ghost ed-mini',
            },
          )
        : '',
    );
  }

  const run = (act) => async () => {
    try {
      await act(docNow());
      state.mode = 'code';
      state.note = '';
      await showStage();
    } catch (error) {
      state.note = wordsOf(error);
    }
    host.redraw();
  };

  function drawNotes() {
    const doc = docNow();
    const rows = [];
    if (doc?.disk) {
      rows.push(
        note(
          'red',
          'This file changed on disk while you edited it',
          'Your words are safe. Nothing was overwritten.',
          button('Merge both', 'Put both changes together', run(mergeDoc), { class: 'primary' }),
          button(
            state.mode === 'disk' ? 'Back to the file' : 'Compare',
            'Compare with the file on disk',
            () => void setMode('disk'),
          ),
          button('Take the disk version', 'Drop your changes. Undo brings them back', run(takeDisk)),
          button('Keep mine', 'Your next save replaces the file on disk', run(keepMine)),
        ),
      );
    } else if (doc?.gone) {
      rows.push(
        note(
          'red',
          'This file was moved or deleted on disk',
          'Save writes it again.',
          button('Save it again', 'Write the file again', () => void save({ force: true })),
        ),
      );
    }
    if (doc?.model && leftToChoose(doc)) {
      rows.push(note('amber', 'Both sides changed the same lines', 'Choose at each marked place, then save.'));
    }
    if (doc?.readOnly) {
      rows.push(note('amber', 'Read only', doc.readOnly));
    }
    const wants = [...(doc?.tools?.linters ?? []), doc?.tools?.formatter].filter((tool) => tool?.repo);
    const server = doc?.language?.state === 'ask' ? [`the ${doc.language.name} language server`] : [];
    const names = [...new Set(wants.map((tool) => tool.name)), ...server];
    const asks = doc?.kind === 'text' && !away() && ((doc.trust === null && names.length > 0) || state.asked);
    if (asks) {
      const list = names.length > 0 ? `Then ${names.join(', ')} and agents can run here.` : 'Then agents can run here.';
      rows.push(
        note(
          'blue',
          'Do you trust this repo?',
          `${list} Its tools and settings are code of the repo, and they run with your rights. This is asked once.`,
          button('Trust this repo', 'Trust this repo', () => answer('yes'), { class: 'primary' }),
          button('No', 'Edit without its tools', () => answer('no')),
        ),
      );
    }
    const offer = doc?.kind === 'text' && !away() && !asks ? serverNote(doc) : null;
    if (offer) {
      rows.push(offer);
    }
    if (doc?.formatFailed) {
      rows.push(note('amber', 'Saved, but not formatted', doc.formatFailed));
    }
    if (doc?.lintFailed) {
      rows.push(note('amber', `${doc.lintFailed.name} did not run`, doc.lintFailed.error));
    }
    if (state.note) {
      const shut = button(icon('close'), 'Close', () => say(''), { class: 'ghost' });
      rows.push(note('amber', state.note, null, shut));
    }
    notes.replaceChildren(...rows);
  }

  const answer = (value) => {
    state.asked = false;
    void host.trust(value).catch((error) => say(wordsOf(error)));
  };

  function drawFoot(monaco) {
    const doc = docNow();
    if (!doc?.model || !state.editor) {
      foot.replaceChildren();
      return;
    }
    const at = state.editor.getPosition() ?? { lineNumber: 1, column: 1 };
    const { errors, warnings, notes: found } = problemsOf(monaco, doc);
    const { language, tools } = doc;
    const tone = { on: 'green', inside: 'green', ask: 'amber', failed: 'red' }[language?.state] ?? 'grey';
    const job = rowOf(language?.id)?.offer?.job;
    const { reading } = language ?? {};
    const spoken = {
      on: reading ? `${language.server} still reads the repo` : `${language?.name} help comes from ${language?.server}`,
      inside: `${language?.name} help comes with the editor`,
      missing: `There is no help for ${language?.name} yet`,
      ask: `${language?.name} help starts when you trust the repo`,
      failed: `${language?.server} did not start`,
      none: 'No language help for this kind of file',
    }[language?.state ?? 'none'];
    const toolNames = [
      ...new Set([...(tools?.linters ?? []), tools?.formatter].filter(Boolean).map((one) => one.name)),
    ];
    foot.replaceChildren(
      button(
        [
          h('i', { class: 'ed-count', 'data-tone': errors > 0 ? 'red' : 'grey' }, String(errors)),
          h('i', { class: 'ed-count', 'data-tone': warnings > 0 ? 'amber' : 'grey' }, String(warnings)),
          h('i', { class: 'ed-count', 'data-tone': found > 0 ? 'blue' : 'grey' }, String(found)),
        ],
        `${errors} errors, ${warnings} warnings, ${found} findings of the map. Go to the next (F8)`,
        () => state.editor.trigger('foot', 'editor.action.marker.next'),
        { class: 'ghost' },
      ),
      button(
        `Ln ${at.lineNumber}, Col ${at.column}`,
        'Go to a line (Ctrl+G)',
        () => {
          state.editor.focus();
          state.editor.trigger('foot', 'editor.action.gotoLine');
        },
        { class: 'ghost' },
      ),
      h('span', { class: 'ed-gap' }),
      toolNames.length > 0 ? h('span', { class: 'ed-tools', title: 'Tools of this repo' }, toolNames.join(', ')) : '',
      button(
        job && !job.error
          ? `Installing ${language.server}`
          : ['typescript', 'css', undefined].includes(language?.id)
            ? doc.model.getLanguageId()
            : language.name,
        away() ? spoken : `${spoken}. Show the help for all languages`,
        () => away() || void openServers(language?.id),
        { 'data-tone': reading ? 'amber' : tone, class: 'ghost ed-lang' },
      ),
      h(
        'span',
        { title: 'How the file is written. A save keeps it' },
        `${NAMES[doc.encoding]}${doc.bom && doc.encoding === 'utf-8' ? ' with BOM' : ''} · ${doc.mixed ? 'Mixed' : doc.eol}`,
      ),
    );
  }

  function drawAround() {
    el.querySelector('.ed-around')?.remove();
    if (state.around && state.group.at) {
      const panel = aroundPanel(state.group.at, {
        open: (file, name) => void host.open(file, { peek: true, find: name }),
        close: toggleAround,
        show: () => host.showOnMap(state.group.at, null),
      });
      el.querySelector('.ed-body').append(panel);
    }
  }

  function draw() {
    drawTabs();
    drawPath();
    drawNotes();
    if (making) {
      void making.then(drawFoot);
    }
  }

  const reveal = async ({ line, find, range }) => {
    const monaco = await ready();
    const { editor } = state;
    const { model } = docNow() ?? {};
    if (!model || editor.getModel() !== model) {
      return;
    }
    const spot = find
      ? model.findNextMatch(
          `\\b(?:function|const|let|class|def|fn|type|interface)\\s+${find}\\b`,
          { lineNumber: 1, column: 1 },
          true,
          true,
          null,
          false,
        )?.range
      : range;
    if (spot) {
      editor.setSelection(spot);
      editor.revealRangeInCenter(spot, monaco.editor.ScrollType.Immediate);
    } else if (line) {
      editor.setPosition({ lineNumber: Math.min(line, model.getLineCount()), column: 1 });
      editor.revealLineInCenter(line, monaco.editor.ScrollType.Immediate);
    }
  };

  return {
    id,
    el,
    say,
    draw,
    save,
    run: (name) => {
      state.editor?.focus();
      state.editor?.trigger('delamain', name);
    },
    goTo: reveal,
    view: () => state.editor?.saveViewState() ?? null,
    focusEditor: (view = null) => {
      if (view) {
        state.editor?.restoreViewState(view);
      }
      state.editor?.focus();
    },
    editor: () => state.editor,
    selected: () => {
      const editor = state.editor;
      const range = editor?.getSelection();
      return range && range.startLineNumber === range.endLineNumber ? editor.getModel()?.getValueInRange(range) : '';
    },
    foot: () => void ready().then(drawFoot),
    options: () => {
      state.editor?.updateOptions(optionsNow(narrow()));
      state.gutter?.blame();
    },
    show: async (group, focused) => {
      const moved = state.group?.at !== group.at;
      state.group = group;
      el.toggleAttribute('data-focus', focused);
      el.toggleAttribute('data-wide', el.clientWidth > WIDE);
      if (moved) {
        state.mode = 'code';
        state.note = '';
        drawAround();
      }
      draw();
      await showStage();
      draw();
    },
    close: () => {
      keepView();
      state.editor?.dispose();
      state.diff?.dispose();
      el.remove();
    },
  };
}
