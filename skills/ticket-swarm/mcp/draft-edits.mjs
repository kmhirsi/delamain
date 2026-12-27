import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { draftThreats } from '../health/architecture/threat-draft.mjs';
import { THREAT_DOC } from '../health/architecture/threat-model.mjs';
import { diskTree } from '../health/architecture/threat-tree.mjs';

export const TITLE_MAX = 120;
export const FILES_MAX = 4;
export const EDITS_MAX = 40;
export const TEXT_MAX = 300_000;

const DOCS = ['docs/MAP.md', 'docs/STORIES.md'];
const STORY = /(?:^|\/)journeys\/stories\/[a-z0-9][\w-]*\.mjs$/u;
const STYLE = /\.(?:css|scss|sass|less)$/u;
const KEPT_OUT = /(?:^|\/)(?:\.git|\.claude|node_modules)(?:\/|$)/u;

export const DRAFT_VIEWS = {
  codebase: {
    name: 'Architecture',
    files: `${DOCS.join(' and ')}, or ${THREAT_DOC} in a draft of its own`,
    takes: (file) => DOCS.includes(file) || file === THREAT_DOC,
  },
  design: {
    name: 'UX',
    files: 'the story files, journeys/stories/<id>.mjs, where the repo has them',
    takes: (file) => STORY.test(file),
  },
  ui: {
    name: 'UI',
    files: 'the stylesheets that hold the tokens and the rules (.css, .scss, .sass, .less)',
    takes: (file) => STYLE.test(file),
  },
};

const fail = (error) => ({ ok: false, error });

const toLf = (text) => text.replaceAll('\r\n', '\n');

function count(text, piece) {
  let n = 0;
  let at = text.indexOf(piece);
  while (at !== -1) {
    n += 1;
    at = text.indexOf(piece, at + piece.length);
  }
  return n;
}

const shown = (text) => JSON.stringify(text.length > 80 ? `${text.slice(0, 80)}…` : text);

export function applyEdits(before, edits) {
  let text = toLf(before);
  for (const [at, edit] of edits.entries()) {
    const old = toLf(edit.old);
    const found = count(text, old);
    if (found !== 1) {
      const why = found === 0 ? 'is not in the file' : `is in the file ${found} times: give more of the text around it`;
      return fail(`Edit ${at + 1}: the text of "old" ${why}. It starts ${shown(old)}.`);
    }
    text = text.replace(old, () => toLf(edit.new));
  }
  return { ok: true, text: before.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text };
}

function placeOf(root, file) {
  if (typeof file !== 'string' || !file || file.includes('\0')) {
    return null;
  }
  const full = path.resolve(root, file);
  const rel = path.relative(root, full).replaceAll('\\', '/');
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || KEPT_OUT.test(rel)) {
    return null;
  }
  return { full, rel };
}

function textOf(full) {
  try {
    return statSync(full).isFile() ? readFileSync(full, 'utf8') : null;
  } catch {
    return null;
  }
}

const isEdit = (edit) => typeof edit?.old === 'string' && edit.old !== '' && typeof edit.new === 'string';

function afterOf(file, before, rel) {
  const hasEdits = Array.isArray(file.edits) && file.edits.length > 0;
  const hasText = typeof file.text === 'string';
  if (hasEdits === hasText) {
    return fail(`${rel}: give "edits" to change the file, or "text" for the whole file, not both.`);
  }
  if (hasText) {
    return file.text.length > TEXT_MAX
      ? fail(`${rel}: the text is over ${TEXT_MAX} characters.`)
      : { ok: true, text: file.text };
  }
  if (before === null) {
    return fail(`${rel} does not exist yet: give its whole "text".`);
  }
  if (file.edits.length > EDITS_MAX || !file.edits.every(isEdit)) {
    return fail(`${rel}: give at most ${EDITS_MAX} edits, each with "old" (text that is in the file) and "new".`);
  }
  const done = applyEdits(before, file.edits);
  return done.ok ? done : fail(`${rel}: ${done.error}`);
}

function fileOf(root, view, file) {
  const place = placeOf(root, file?.path);
  if (!place) {
    return fail('Give each file a "path" inside the repo, with forward slashes.');
  }
  const rules = DRAFT_VIEWS[view];
  if (!rules.takes(place.rel)) {
    return fail(`${place.rel} is not a file of the ${rules.name} view. A draft of that view changes ${rules.files}.`);
  }
  const before = textOf(place.full);
  const threats = place.rel === THREAT_DOC;
  if (before === null && !threats && !existsSync(path.dirname(place.full))) {
    return fail(`${place.rel}: its folder does not exist, so this repo keeps no such file.`);
  }
  const after = afterOf(file, before, place.rel);
  if (!after.ok) {
    return after;
  }
  if (before !== null && toLf(after.text) === toLf(before)) {
    return fail(`${place.rel}: the draft changes nothing.`);
  }
  const checked = threats ? draftThreats({ before, after: after.text }, diskTree(root)) : after;
  return checked.ok ? { ok: true, file: { path: place.rel, before, after: checked.text } } : checked;
}

export function readDraft(root, input) {
  const view = input?.view;
  if (!Object.hasOwn(DRAFT_VIEWS, view)) {
    return fail(`Give "view" as one of: ${Object.keys(DRAFT_VIEWS).join(', ')}.`);
  }
  const title = typeof input.title === 'string' ? input.title.replaceAll(/\s+/gu, ' ').trim() : '';
  if (!title || title.length > TITLE_MAX) {
    return fail(`Give "title" as one line of at most ${TITLE_MAX} characters that says what changes.`);
  }
  const given = Array.isArray(input.files) ? input.files : [];
  if (given.length === 0 || given.length > FILES_MAX) {
    return fail(`Give "files" as 1 to ${FILES_MAX} files.`);
  }
  const files = [];
  for (const one of given) {
    const read = fileOf(path.resolve(root), view, one);
    if (!read.ok) {
      return read;
    }
    if (files.some((file) => file.path === read.file.path)) {
      return fail(`${read.file.path} is given twice: put all its edits in one entry.`);
    }
    files.push(read.file);
  }
  if (files.length > 1 && files.some((file) => file.path === THREAT_DOC)) {
    return fail(`Give ${THREAT_DOC} a draft of its own: the owner confirms it as a whole.`);
  }
  return { ok: true, view, title, files };
}
