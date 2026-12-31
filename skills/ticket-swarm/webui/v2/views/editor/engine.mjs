import { h } from '../../shell/dom.mjs';

const VENDOR = new URL('../../../vendor/monaco/', import.meta.url);
const WORKERS = { json: 'json', css: 'css', scss: 'css', less: 'css', html: 'html' };
const DOCS_OPEN = 'expandSuggestionDocs';
const DOCS_KEY = 'webui.editor.docs';
const TOKENS = [
  ['', 'text'],
  ['comment', 'faint'],
  ['string', 'green'],
  ['regexp', 'green'],
  ['keyword', 'purple'],
  ['number', 'amber'],
  ['constant', 'amber'],
  ['variable.predefined', 'amber'],
  ['type', 'blue'],
  ['tag', 'blue'],
  ['attribute.name', 'purple'],
  ['attribute.value', 'green'],
  ['string.key.json', 'blue'],
  ['string.value.json', 'green'],
  ['delimiter', 'muted'],
  ['operator', 'muted'],
];
const COLOURS = {
  'editor.background': ['panel'],
  'editor.foreground': ['text'],
  'editorLineNumber.foreground': ['faint', 0.75],
  'editorLineNumber.activeForeground': ['text'],
  'editor.selectionBackground': ['blue', 0.28],
  'editor.inactiveSelectionBackground': ['blue', 0.14],
  'editor.selectionHighlightBackground': ['blue', 0.12],
  'editor.wordHighlightBackground': ['blue', 0.12],
  'editor.wordHighlightStrongBackground': ['blue', 0.2],
  'editor.findMatchBackground': ['amber', 0.45],
  'editor.findMatchHighlightBackground': ['amber', 0.22],
  'editor.lineHighlightBackground': ['text', 0.04],
  'editor.lineHighlightBorder': ['text', 0],
  'editorCursor.foreground': ['blue'],
  'editorIndentGuide.background1': ['line', 0.6],
  'editorIndentGuide.activeBackground1': ['faint', 0.8],
  'editorBracketMatch.background': ['blue', 0.16],
  'editorBracketMatch.border': ['blue', 0.5],
  'editorBracketHighlight.foreground1': ['blue'],
  'editorBracketHighlight.foreground2': ['purple'],
  'editorBracketHighlight.foreground3': ['amber'],
  'editorBracketHighlight.unexpectedBracket.foreground': ['red'],
  'editorGutter.background': ['panel'],
  'editorStickyScroll.background': ['panel'],
  'editorStickyScrollHover.background': ['raised'],
  'editorStickyScroll.border': ['line'],
  'editorWidget.background': ['panel'],
  'editorWidget.border': ['line'],
  'editorSuggestWidget.background': ['panel'],
  'editorSuggestWidget.border': ['line'],
  'editorSuggestWidget.selectedBackground': ['blue', 0.18],
  'editorSuggestWidget.selectedForeground': ['text'],
  'editorSuggestWidget.highlightForeground': ['blue'],
  'editorSuggestWidget.focusHighlightForeground': ['blue'],
  'editorHoverWidget.background': ['panel'],
  'editorHoverWidget.border': ['line'],
  'editorError.foreground': ['red'],
  'editorWarning.foreground': ['amber'],
  'editorInfo.foreground': ['blue'],
  'editorHint.foreground': ['faint'],
  'editorLightBulb.foreground': ['amber'],
  'editorLightBulbAutoFix.foreground': ['blue'],
  'editorCodeLens.foreground': ['blue'],
  'editorOverviewRuler.border': ['line', 0],
  'peekView.border': ['blue'],
  'peekViewEditor.background': ['canvas'],
  'peekViewEditorGutter.background': ['canvas'],
  'peekViewResult.background': ['raised'],
  'peekViewResult.selectionBackground': ['blue', 0.2],
  'peekViewResult.selectionForeground': ['text'],
  'peekViewTitle.background': ['raised'],
  'peekViewTitleLabel.foreground': ['text'],
  'peekViewTitleDescription.foreground': ['muted'],
  'diffEditor.insertedTextBackground': ['green', 0.26],
  'diffEditor.removedTextBackground': ['red', 0.26],
  'diffEditor.insertedLineBackground': ['green', 0.12],
  'diffEditor.removedLineBackground': ['red', 0.12],
  'scrollbarSlider.background': ['faint', 0.3],
  'scrollbarSlider.hoverBackground': ['faint', 0.45],
  'scrollbarSlider.activeBackground': ['faint', 0.6],
  'scrollbar.shadow': ['line'],
  'input.background': ['canvas'],
  'input.foreground': ['text'],
  'input.border': ['line'],
  'inputOption.activeBackground': ['blue', 0.25],
  'inputOption.activeBorder': ['blue'],
  'list.hoverBackground': ['raised'],
  'list.focusBackground': ['blue', 0.18],
  'list.activeSelectionBackground': ['blue', 0.18],
  'list.activeSelectionForeground': ['text'],
  'list.highlightForeground': ['blue'],
  'quickInput.background': ['panel'],
  'quickInput.foreground': ['text'],
  'quickInputList.focusBackground': ['blue', 0.18],
  'quickInputList.focusForeground': ['text'],
  'menu.background': ['panel'],
  'menu.foreground': ['text'],
  'menu.border': ['line'],
  'menu.selectionBackground': ['blue', 0.18],
  'menu.selectionForeground': ['text'],
  'menu.separatorBackground': ['line'],
  'keybindingLabel.background': ['raised'],
  'keybindingLabel.foreground': ['muted'],
  'keybindingLabel.border': ['line'],
  'keybindingLabel.bottomBorder': ['line'],
  focusBorder: ['blue'],
  foreground: ['text'],
  descriptionForeground: ['muted'],
  'icon.foreground': ['muted'],
  'widget.shadow': ['line', 0.4],
  'textLink.foreground': ['blue'],
  'textLink.activeForeground': ['blue'],
  'textCodeBlock.background': ['raised'],
};

const two = (n) => Math.round(n).toString(16).padStart(2, '0');

function inkReader() {
  const paint = h('canvas', { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const probe = h('i', { class: 'ed-probe' });
  document.body.append(probe);
  const read = (token) => {
    probe.style.setProperty('--ed-ink', `var(--${token})`);
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = getComputedStyle(probe).color;
    paint.fillRect(0, 0, 1, 1);
    return Array.from(paint.getImageData(0, 0, 1, 1).data.slice(0, 3), two).join('');
  };
  return { read, done: () => probe.remove() };
}

function paintTheme(monaco) {
  const ink = inkReader();
  const dark = getComputedStyle(document.documentElement).colorScheme;
  const isDark = dark === 'dark' || (dark !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  monaco.editor.defineTheme('delamain', {
    base: isDark ? 'vs-dark' : 'vs',
    inherit: true,
    rules: TOKENS.map(([token, name]) => ({ token, foreground: ink.read(name), fontStyle: '' })),
    colors: Object.fromEntries(
      Object.entries(COLOURS).map(([name, [token, alpha = 1]]) => [name, `#${ink.read(token)}${two(alpha * 255)}`]),
    ),
  });
  monaco.editor.setTheme('delamain');
  ink.done();
}

const sheetOf = (href) =>
  new Promise((resolve) => {
    const link = h('link', { rel: 'stylesheet', href });
    link.addEventListener('load', resolve);
    link.addEventListener('error', resolve);
    document.head.append(link);
  });

const nothing = () => ({ dispose: () => {} });

function memory() {
  const kept = new Map([[DOCS_OPEN, localStorage.getItem(DOCS_KEY) !== 'false']]);
  const get = (key, _scope, fallback) => kept.get(key) ?? fallback;
  return {
    onDidChangeValue: () => nothing,
    onDidChangeTarget: nothing,
    onWillSaveState: nothing,
    get,
    getBoolean: get,
    getNumber: get,
    getObject: get,
    store: (key, value) => {
      kept.set(key, value);
      if (key === DOCS_OPEN) {
        localStorage.setItem(DOCS_KEY, String(value));
      }
    },
    storeAll: (rows) => {
      for (const { key, value } of rows) {
        kept.set(key, value);
      }
    },
    remove: (key) => kept.delete(key),
    keys: () => [...kept.keys()],
    isNew: () => false,
    hasScope: () => true,
    log: () => {},
    switch: async () => {},
    flush: async () => {},
    optimize: async () => {},
  };
}

async function teachMarkup(monaco) {
  const { conf, language } = await monaco.languages
    .getLanguages()
    .find(({ id }) => id === 'html')
    .loader();
  for (const id of ['vue', 'svelte']) {
    monaco.languages.register({ id, extensions: [`.${id}`] });
    monaco.languages.setLanguageConfiguration(id, conf);
    monaco.languages.setMonarchTokensProvider(id, language);
  }
  monaco.languages.register({ id: 'json', extensions: ['.jsonc'], filenames: ['.prettierrc'] });
  monaco.languages.register({ id: 'dockerfile', filenames: ['Containerfile'], filenamePatterns: ['Dockerfile.*'] });
}

async function load() {
  globalThis.MonacoEnvironment = {
    getWorker: (_id, label) =>
      new Worker(new URL(`${WORKERS[label] ?? 'editor'}.worker.mjs`, VENDOR), { type: 'module', name: label }),
  };
  const [monaco] = await Promise.all([
    import(new URL('monaco.mjs', VENDOR).href),
    sheetOf(new URL('monaco.css', VENDOR).href),
    document.fonts.ready,
  ]);
  const plain = { documentFormattingEdits: false, documentRangeFormattingEdits: false };
  for (const language of [
    monaco.jsonDefaults,
    monaco.cssDefaults,
    monaco.lessDefaults,
    monaco.scssDefaults,
    monaco.htmlDefaults,
  ]) {
    language.setModeConfiguration({ ...language.modeConfiguration, ...plain });
  }
  monaco.jsonDefaults.setDiagnosticsOptions({ validate: true, comments: 'ignore', trailingCommas: 'ignore' });
  monaco.editor.create(h('div'), {}, { storageService: memory() }).dispose();
  await teachMarkup(monaco);
  paintTheme(monaco);
  const again = () => paintTheme(monaco);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', again);
  new MutationObserver(again).observe(document.documentElement, { attributeFilter: ['data-theme'] });
  return monaco;
}

let loading = null;
export const engine = () => {
  loading ??= load();
  return loading;
};

export function zoneWidget(editor, after, el, { gutter = false } = {}) {
  const seat = h('div', { class: 'ed-zone' }, el);
  const widget = {
    getId: () => `delamain-zone-${seat.dataset.id}`,
    getDomNode: () => seat,
    getPosition: () => null,
  };
  seat.dataset.id = String(performance.now());
  const zone = {
    afterLineNumber: after,
    heightInPx: 1,
    domNode: h('div'),
    onDomNodeTop: (top) => seat.style.setProperty('--ed-top', `${top}px`),
  };
  let id = null;
  const fit = () => {
    const { contentLeft, contentWidth, verticalScrollbarWidth } = editor.getLayoutInfo();
    const left = gutter ? 0 : contentLeft;
    seat.style.setProperty('--ed-left', `${left}px`);
    seat.style.setProperty('--ed-wide', `${contentWidth + contentLeft - left - verticalScrollbarWidth}px`);
    editor.changeViewZones((zones) => {
      zone.heightInPx = seat.offsetHeight;
      if (id === null) {
        id = zones.addZone(zone);
      } else {
        zones.layoutZone(id);
      }
    });
  };
  editor.addOverlayWidget(widget);
  const watch = new ResizeObserver(fit);
  watch.observe(seat);
  const laid = editor.onDidLayoutChange(fit);
  fit();
  return {
    el: seat,
    close: () => {
      watch.disconnect();
      laid.dispose();
      editor.removeOverlayWidget(widget);
      editor.changeViewZones((zones) => zones.removeZone(id));
    },
  };
}
