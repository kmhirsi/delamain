import { mapFacts, onMapFacts } from '../../shell/editor-seat.mjs';
import { call, wordsOf } from './api.mjs';
import { allDocs, docAt, isDirty, onDocs, pathOf, putText, sayOf, saysFor } from './docs.mjs';
import { rangeIn, rangeOut } from './language.mjs';
import { settings } from './settings.mjs';

const WAIT_MS = 350;
const LEVELS = { 1: 'error', 2: 'warning', 3: 'info', 4: 'hint' };
const FACES = { error: 'Error', warning: 'Warning', info: 'Info', hint: 'Hint' };
const timers = new Map();
const found = new Map();
const heard = new Set();

export const onChecks = (listener) => heard.add(listener);
const tell = (path) => {
  for (const listener of heard) {
    listener(path);
  }
};

const markerOf = (monaco, item) => {
  const range = rangeIn(monaco, item.range);
  const code = item.code && item.code !== 'undefined' ? String(item.code) : '';
  return {
    ...range,
    startLineNumber: range.startLineNumber,
    startColumn: range.startColumn,
    endLineNumber: range.endLineNumber,
    endColumn: range.endColumn,
    message: item.message,
    source: item.source,
    code: code && item.href ? { value: code, target: monaco.Uri.parse(item.href) } : code,
    severity: monaco.MarkerSeverity[FACES[item.severity]],
    tags: item.tags ?? [],
  };
};

const languageItem = (one, name) => ({
  source: one.source === 'typescript' || one.source === 'ts' ? 'TypeScript' : (one.source ?? name),
  code: one.code,
  severity: LEVELS[one.severity] ?? 'error',
  message: one.message,
  range: one.range,
  tags: one.tags,
  raw: one,
});

const still = (doc, version) => doc.model && !doc.model.isDisposed() && doc.model.getVersionId() === version;

async function lint(monaco, doc, version) {
  const wanted = doc.tools?.linters.some((tool) => tool.on);
  const rows = wanted ? await call('lint', { path: doc.path, text: doc.model.getValue() }) : [];
  if (still(doc, version)) {
    const items = rows.flatMap((row) => row.items);
    doc.lintFailed = rows.find((row) => row.error) ?? null;
    found.set(doc.path, { ...found.get(doc.path), lint: items });
    monaco.editor.setModelMarkers(
      doc.model,
      'lint',
      items.map((item) => markerOf(monaco, item)),
    );
  }
}

async function diagnose(monaco, doc, version) {
  if (doc.language?.state !== 'on') {
    return;
  }
  const { items, status } = await call('diagnose', { path: doc.path, docs: saysFor(doc.path) });
  doc.language = status;
  if (still(doc, version)) {
    const mine = items.map((one) => languageItem(one, status.name));
    found.set(doc.path, { ...found.get(doc.path), language: mine });
    monaco.editor.setModelMarkers(
      doc.model,
      'language',
      mine.map((item) => markerOf(monaco, item)),
    );
  }
}

function mapMarks(monaco, doc) {
  const issues = mapFacts().snapshot?.fileStates?.[doc.path]?.issues ?? [];
  const last = doc.model.getLineCount();
  monaco.editor.setModelMarkers(
    doc.model,
    'map',
    issues
      .filter((issue) => issue.line >= 1 && issue.line <= last)
      .map(({ check, line, value, threshold }) => ({
        startLineNumber: line,
        endLineNumber: line,
        startColumn: doc.model.getLineFirstNonWhitespaceColumn(line) || 1,
        endColumn: doc.model.getLineMaxColumn(line),
        message: `${check}: ${value}, over the limit of ${threshold}`,
        source: 'The map',
        severity: monaco.MarkerSeverity.Info,
      })),
  );
}

export function checkNow(monaco, doc) {
  clearTimeout(timers.get(doc.path));
  if (!doc.model || doc.heavy) {
    return;
  }
  const version = doc.model.getVersionId();
  mapMarks(monaco, doc);
  void Promise.allSettled([lint(monaco, doc, version), diagnose(monaco, doc, version)]).then(() => tell(doc.path));
}

const checkSoon = (monaco, doc) => {
  clearTimeout(timers.get(doc.path));
  timers.set(
    doc.path,
    setTimeout(() => checkNow(monaco, doc), WAIT_MS),
  );
};

const touches = (a, b) =>
  a.start.line <= b.end.line &&
  b.start.line <= a.end.line &&
  !(a.end.line === b.start.line && a.end.character < b.start.character) &&
  !(b.end.line === a.start.line && b.end.character < a.start.character);

function quickFixes(monaco) {
  const editsOf = (path, edits) =>
    edits.map((edit) => ({
      resource: docAt(path).model.uri,
      versionId: undefined,
      textEdit: { range: rangeIn(monaco, edit.range), text: edit.text },
    }));
  return {
    provideCodeActions: async (model, range, context) => {
      const path = pathOf(model.uri);
      const doc = docAt(path);
      const at = rangeOut(range);
      const { lint: linted = [], language = [] } = found.get(path) ?? {};
      const fromLint = linted
        .filter((item) => touches(item.range, at))
        .flatMap((item) =>
          item.fixes.map((fix) => ({
            title: fix.title,
            kind: 'quickfix',
            isPreferred: fix.preferred,
            diagnostics: context.markers.filter((marker) => marker.message === item.message),
            edit: { edits: editsOf(path, fix.edits) },
          })),
        );
      const wrong = language.filter((item) => touches(item.range, at)).map((item) => item.raw);
      const more =
        wrong.length > 0 && doc.language?.state === 'on'
          ? await call('ask', { what: 'actions', path, docs: saysFor(path), range: at, diagnostics: wrong }).catch(
              () => null,
            )
          : null;
      const fromLanguage = (more?.answer ?? [])
        .filter((one) => one.files.every((file) => docAt(file.path)?.model))
        .map((one) => ({
          title: one.title,
          kind: 'quickfix',
          isPreferred: one.preferred,
          diagnostics: context.markers,
          edit: { edits: one.files.flatMap((file) => editsOf(file.path, file.edits)) },
        }));
      return { actions: [...fromLint, ...fromLanguage], dispose: () => {} };
    },
  };
}

export async function fixDoc(doc) {
  const { text } = await call('fix', { path: doc.path, text: doc.model.getValue() });
  await putText(doc, text);
}

export async function formatDoc(doc) {
  const answer = await call('format', { path: doc.path, text: doc.model.getValue() });
  if (answer.text !== undefined) {
    await putText(doc, answer.text);
  }
  return answer;
}

export async function beforeSave(doc) {
  const now = settings();
  doc.formatFailed = null;
  if (!isDirty(doc) || doc.heavy) {
    return;
  }
  try {
    if (now.fixOnSave && doc.tools?.linters.some((tool) => tool.on)) {
      await fixDoc(doc);
    }
    if (now.formatOnSave && doc.tools?.formatter?.on) {
      await formatDoc(doc);
    }
  } catch (error) {
    doc.formatFailed = wordsOf(error);
  }
}

export function teachChecks(monaco) {
  monaco.languages.registerCodeActionProvider({ scheme: 'repo' }, quickFixes(monaco), {
    providedCodeActionKinds: ['quickfix'],
  });
  monaco.editor.onDidChangeMarkers((uris) => {
    for (const uri of uris) {
      tell(pathOf(uri));
    }
  });
  onDocs((what, doc) => {
    if (['edited', 'opened', 'reread', 'settled', 'checked'].includes(what)) {
      checkSoon(monaco, doc);
    }
  });
  onMapFacts(() => {
    for (const doc of allDocs().filter((one) => one.model)) {
      mapMarks(monaco, doc);
    }
  });
}

export function problemsOf(monaco, doc) {
  const markers = doc.model ? monaco.editor.getModelMarkers({ resource: doc.model.uri }) : [];
  const count = (face) => markers.filter((one) => one.severity === monaco.MarkerSeverity[face]).length;
  return { errors: count('Error'), warnings: count('Warning'), notes: count('Info') };
}

export const textNow = (path) => sayOf(path).text;
