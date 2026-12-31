import { call, wordsOf } from './api.mjs';
import { draftsOf } from './drafts.mjs';
import { engine } from './engine.mjs';
import { diffLines } from './line-diff.mjs';

const POLL_MS = 1500;
const DRAFT_MS = 300;
const KEPT = 40;
const MARK = /^<{7} [\s\S]*?^={7}$[\s\S]*?^>{7} /mu;

const held = new Map();
const heard = new Set();
const origin = Date.now() * 1000;
const seat = { drafts: draftsOf(''), shown: () => [], before: async () => {} };

export const docAt = (path) => held.get(path) ?? null;
export const allDocs = () => [...held.values()];
export const isDirty = (doc) => Boolean(doc?.model) && doc.model.getAlternativeVersionId() !== doc.saved;
export const dirtyDocs = () => allDocs().filter(isDirty);
export const onDocs = (listener) => heard.add(listener);

const tell = (what, doc) => {
  for (const listener of heard) {
    listener(what, doc);
  }
};

export const uriOf = (monaco, path, scheme = 'repo') => monaco.Uri.from({ scheme, path: `/${path}` });
export const pathOf = (uri) => (uri.scheme === 'repo' ? uri.path.slice(1) : null);

export function seatDocs({ root, shown, before }) {
  Object.assign(seat, { drafts: draftsOf(root), shown, before });
}

export function editsTo(monaco, model, next) {
  const old = model.getLinesContent();
  const lines = next.split('\n');
  return diffLines(old, lines).map(({ from, to, at, until }) => {
    const into = lines.slice(at, until);
    if (to < old.length) {
      return { range: new monaco.Range(from + 1, 1, to + 1, 1), text: into.map((line) => `${line}\n`).join('') };
    }
    const end = [old.length, old.at(-1).length + 1];
    return from > 0
      ? { range: new monaco.Range(from, old[from - 1].length + 1, ...end), text: into.map((l) => `\n${l}`).join('') }
      : { range: new monaco.Range(1, 1, ...end), text: into.join('\n') };
  });
}

export async function putText(doc, next) {
  const monaco = await engine();
  const edits = editsTo(monaco, doc.model, next);
  if (edits.length > 0) {
    doc.model.pushStackElement();
    doc.model.pushEditOperations([], edits, () => null);
    doc.model.pushStackElement();
  }
}

const keepDraft = (doc) => {
  clearTimeout(doc.draftTimer);
  doc.draftTimer = null;
  if (isDirty(doc)) {
    void seat.drafts.put(doc.path, { text: doc.model.getValue(), base: doc.base, hash: doc.hash });
  } else {
    void seat.drafts.drop(doc.path);
  }
};

function watch(doc) {
  doc.model.onDidChangeContent(() => {
    clearTimeout(doc.draftTimer);
    doc.draftTimer = setTimeout(() => keepDraft(doc), DRAFT_MS);
    tell('edited', doc);
  });
}

const facts = ({ encoding, bom, eol, mixed, readOnly, tools, language, offer, trust, heavy, size }) => ({
  encoding,
  bom,
  eol,
  mixed,
  readOnly,
  tools,
  language,
  offer,
  trust,
  heavy,
  size,
});

async function read(doc) {
  try {
    const [monaco, view, draft] = await Promise.all([
      engine(),
      call('open', { path: doc.path }),
      seat.drafts.get(doc.path),
    ]);
    Object.assign(doc, { kind: view.kind, ...facts(view) });
    if (view.kind !== 'text') {
      return doc;
    }
    const mine = draft && draft.text !== view.text && !view.readOnly ? draft : null;
    const uri = uriOf(monaco, doc.path);
    doc.model = monaco.editor.getModel(uri) ?? monaco.editor.createModel('', undefined, uri);
    doc.model.setEOL(monaco.editor.EndOfLineSequence.LF);
    doc.model.setValue(mine ? mine.base : view.text);
    doc.base = mine ? mine.base : view.text;
    doc.hash = mine ? mine.hash : view.hash;
    doc.saved = doc.model.getAlternativeVersionId();
    watch(doc);
    if (mine) {
      await putText(doc, mine.text);
      doc.disk = mine.hash === view.hash ? null : { text: view.text, hash: view.hash };
    }
  } catch (error) {
    Object.assign(doc, { kind: 'failed', error: wordsOf(error) });
    held.delete(doc.path);
  }
  return doc;
}

export function openDoc(path) {
  if (!held.has(path)) {
    const doc = { path, kind: 'reading', editors: [], disk: null, gone: false, turn: 0, readOnly: null };
    held.set(path, doc);
    doc.ready = read(doc).then((done) => {
      tell('opened', done);
      return done;
    });
  }
  return held.get(path).ready;
}

export function sayOf(path) {
  const doc = held.get(path);
  return { path, text: doc.model.getValue(), n: origin + doc.model.getVersionId() };
}

export const saysFor = (path) => [
  sayOf(path),
  ...dirtyDocs()
    .filter((doc) => doc.path !== path && !doc.heavy)
    .map((doc) => sayOf(doc.path)),
];

export const leftToChoose = (doc) => Boolean(doc.merged) && MARK.test(doc.model.getValue());

async function store(doc, { force = false } = {}) {
  if (doc.readOnly) {
    throw new Error(doc.readOnly);
  }
  if (doc.disk && !doc.gone) {
    throw new Error('This file changed on disk. Merge the two versions first.');
  }
  if (leftToChoose(doc)) {
    throw new Error('Choose at the marked lines first.');
  }
  await seat.before(doc);
  if (!isDirty(doc) && !doc.gone) {
    return true;
  }
  const version = doc.model.getAlternativeVersionId();
  const text = doc.model.getValue();
  const answer = await call('save', { path: doc.path, text, hash: doc.hash, force: force || doc.gone });
  doc.turn += 1;
  if (!answer.saved) {
    doc.gone = answer.gone;
    doc.disk = answer.gone ? null : { text: answer.text, hash: answer.hash };
    return false;
  }
  Object.assign(doc, { hash: answer.hash, base: text, saved: version, disk: null, gone: false, merged: false });
  keepDraft(doc);
  return true;
}

export function saveDoc(doc, options) {
  doc.saving ??= store(doc, options).finally(() => {
    doc.saving = null;
    tell('saved', doc);
  });
  return doc.saving;
}

const settle = (doc, { text, hash }) => {
  Object.assign(doc, { base: text, hash, disk: null, gone: false });
  doc.saved = doc.model.getValue() === text ? doc.model.getAlternativeVersionId() : -1;
  keepDraft(doc);
  tell('settled', doc);
};

export function seeSaved(doc) {
  if (!doc.disk && !doc.gone && doc.model.getValue() === doc.base) {
    settle(doc, { text: doc.base, hash: doc.hash });
  }
}

export async function mergeDoc(doc) {
  const { disk } = doc;
  const merged = await call('merge', { base: doc.base, mine: doc.model.getValue(), theirs: disk.text });
  await putText(doc, merged.text);
  doc.merged = merged.conflicts > 0;
  settle(doc, disk);
  return merged.conflicts;
}

export async function takeDisk(doc) {
  const { disk } = doc;
  await putText(doc, disk.text);
  settle(doc, disk);
}

export const keepMine = (doc) => settle(doc, doc.disk);

async function reread(doc, row, turn) {
  const view = await call('open', { path: doc.path });
  if (doc.turn !== turn || doc.saving || view.kind !== 'text') {
    return;
  }
  if (isDirty(doc) && doc.model.getValue() !== view.text) {
    doc.disk = { text: view.text, hash: view.hash };
    tell('conflict', doc);
    return;
  }
  Object.assign(doc, facts(view));
  await putText(doc, view.text);
  settle(doc, view);
  tell('reread', doc);
}

async function look() {
  const docs = allDocs().filter((doc) => doc.model);
  if (docs.length === 0 || document.hidden) {
    return;
  }
  const turns = new Map(docs.map((doc) => [doc.path, doc.turn]));
  const { files } = await call('state', { files: docs.map((doc) => doc.path) });
  await Promise.all(
    files.map(async (row) => {
      const doc = held.get(row.path);
      if (!doc || doc.saving || doc.turn !== turns.get(row.path)) {
        return;
      }
      const before = JSON.stringify([doc.readOnly, doc.editors.map((one) => one.chat), doc.gone]);
      Object.assign(doc, { readOnly: row.readOnly, editors: row.editors, gone: row.hash === null });
      if (before !== JSON.stringify([doc.readOnly, doc.editors.map((one) => one.chat), doc.gone])) {
        tell('state', doc);
      }
      if (doc.checks !== row.checks) {
        doc.checks = row.checks;
        tell('checked', doc);
      }
      if (row.hash !== null && row.hash !== doc.hash && row.hash !== doc.disk?.hash) {
        await reread(doc, row, doc.turn);
      }
    }),
  );
}

const prune = () => {
  const shown = new Set(seat.shown());
  const spare = allDocs().filter((doc) => !shown.has(doc.path) && !isDirty(doc) && doc.kind !== 'reading');
  for (const doc of spare.slice(0, Math.max(0, spare.length - KEPT))) {
    held.delete(doc.path);
    doc.model?.dispose();
  }
};

export function watchDisk() {
  const turn = async () => {
    try {
      await look();
      prune();
    } catch {
      seat.missed = true;
    }
    setTimeout(turn, POLL_MS);
  };
  setTimeout(turn, POLL_MS);
  addEventListener('pagehide', () => {
    for (const doc of allDocs().filter((one) => one.draftTimer)) {
      keepDraft(doc);
    }
  });
}

export async function openDrafts() {
  const paths = await seat.drafts.paths();
  await Promise.all(paths.map(openDoc));
}
