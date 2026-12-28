import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  confirmedText,
  diskTree,
  draftDigest,
  MAP_DOC,
  readThreats,
  THREAT_DOC,
} from '../../health/architecture-record.mjs';
import { readDraft } from '../../mcp/draft-edits.mjs';
import { changesOf, draftOf } from '../codebase/webui-codebase-draft.mjs';
import { lineDiff, newFile } from './pet-diff.mjs';
import {
  mapFacts,
  stepChanges,
  stepFacts,
  storyFacts,
  threatFacts,
  tokenChanges,
  tokenFacts,
} from './pet-draft-facts.mjs';
import { branchOf, commitFiles, commitMessage } from '../server/webui-repo-acts.mjs';
import { PetError } from './pet-prompt.mjs';

const DIFF_LINES = 600;
const SAFE_ID = /^[\w-]{1,120}$/u;

function textOf(root, file) {
  try {
    const full = path.join(root, file);
    return statSync(full).isFile() ? readFileSync(full, 'utf8') : null;
  } catch {
    return null;
  }
}

const FACTS = { [MAP_DOC]: mapFacts, [THREAT_DOC]: threatFacts };
const NAMES = { [MAP_DOC]: 'map', [THREAT_DOC]: 'threats' };
const day = (at) => new Date(at).toISOString().slice(0, 10);

const editOf = ({ before, after }) =>
  before === null
    ? { mode: 'new', ...newFile(after, { max: DIFF_LINES }) }
    : { mode: 'edit', ...lineDiff(before, after, { max: DIFF_LINES }) };

async function viewFacts(root, record) {
  const [first] = record.files;
  if (record.view === 'ui') {
    return tokenFacts(record.files.flatMap((file) => tokenChanges(file.before, file.after)));
  }
  if (record.view === 'design') {
    return stepFacts(stepChanges(first.before, first.after));
  }
  const facts = await Promise.all(
    record.files.map(async (file) => {
      const changes = await changesOf(root, { file: file.path, before: file.before, after: file.after });
      return (FACTS[file.path] ?? storyFacts)(changes);
    }),
  );
  return facts.flat();
}

const cardOf = (record) => ({
  state: record.state,
  view: record.view,
  title: record.title,
  files: record.files.map(({ path: file, fresh, edit }) => ({ path: file, fresh, edit })),
  facts: record.facts ?? [],
  error: record.error ?? null,
  commit: record.commit ?? null,
  ...(record.files.some((file) => file.path === THREAT_DOC) ? { confirm: true } : {}),
});

export function petDrafts({ root: given, dir, now = Date.now, draw = draftOf }) {
  const root = path.resolve(given);
  const folder = path.join(dir, 'drafts');
  const records = new Map();
  const drawn = new Map();
  let loaded = false;

  const fileOf = (id) => path.join(folder, `${id}.json`);

  function load() {
    if (loaded) {
      return;
    }
    loaded = true;
    let names = [];
    try {
      names = readdirSync(folder).filter((name) => name.endsWith('.json'));
    } catch {}
    for (const name of names) {
      try {
        const record = JSON.parse(readFileSync(path.join(folder, name), 'utf8'));
        if (SAFE_ID.test(record?.id ?? '') && !records.has(record.id)) {
          records.set(record.id, record);
        }
      } catch {}
    }
  }

  function keep(record) {
    records.set(record.id, record);
    mkdirSync(folder, { recursive: true });
    writeFileSync(fileOf(record.id), JSON.stringify(record));
  }

  function drop(record) {
    drawn.delete(record.id);
    rmSync(fileOf(record.id), { force: true });
  }

  function need(id, state) {
    load();
    const record = SAFE_ID.test(String(id)) ? records.get(id) : null;
    if (!record) {
      throw new PetError(404, 'This draft is gone. Ask the agent for it again.');
    }
    if (record.state !== state) {
      throw new PetError(409, `This draft is ${record.state}, so there is nothing to do with it.`);
    }
    return record;
  }

  async function build({ thread, id, input }) {
    load();
    if (!SAFE_ID.test(String(id))) {
      return { patch: { state: 'failed', error: 'The draft has no usable id.' }, replaced: [] };
    }
    const read = readDraft(root, input);
    if (!read.ok) {
      return { patch: { state: 'failed', error: read.error }, replaced: [] };
    }
    const files = read.files.map((file) => ({ ...file, fresh: file.before === null, edit: editOf(file) }));
    const record = { id, thread, view: read.view, title: read.title, at: now(), state: 'open', files };
    record.facts = await viewFacts(root, record).catch(() => []);
    const replaced = [...records.values()].filter((old) => old.state === 'open' && old.view === record.view);
    for (const old of replaced) {
      old.state = 'replaced';
      drop(old);
    }
    keep(record);
    return { patch: cardOf(record), replaced: replaced.map((old) => ({ thread: old.thread, id: old.id })) };
  }

  function open() {
    load();
    return [...records.values()]
      .filter((record) => record.state === 'open')
      .map(({ id, thread, view, title, at }) => ({ id, thread, view, title, at }));
  }

  async function previewOf(record) {
    const [first] = record.files;
    if (record.view === 'ui') {
      return { tokens: record.files.flatMap((file) => tokenChanges(file.before, file.after)) };
    }
    if (record.view === 'design') {
      return { story: stepChanges(first.before, first.after) };
    }
    const main = record.files.find((file) => file.path === MAP_DOC) ?? first;
    if (!drawn.has(record.id)) {
      const texts = Object.fromEntries(record.files.map((file) => [file.path, file.after]));
      drawn.set(record.id, draw(root, { file: main.path, before: main.before, after: main.after, texts }));
    }
    return { name: NAMES[main.path] ?? 'stories', drawn: await drawn.get(record.id) };
  }

  async function full(id) {
    const record = need(id, 'open');
    const { thread, view, title } = record;
    return { id, thread, view, title, ...cardOf(record), preview: await previewOf(record) };
  }

  function sheet(id, file) {
    const found = need(id, 'open').files.find((one) => one.path === file && file.endsWith('.css'));
    if (!found) {
      throw new PetError(404, 'This draft has no such stylesheet.');
    }
    return { type: 'text/css; charset=utf-8', data: found.after };
  }

  const textFor = (file, unticked) =>
    file.path === THREAT_DOC
      ? confirmedText(file.after, { digest: draftDigest(file.after), drop: unticked, at: day(now()) })
      : file.after;

  async function accept(id, { drop: unticked = [] } = {}) {
    const record = need(id, 'open');
    const moved = record.files.find((file) => textOf(root, file.path) !== file.before);
    if (moved) {
      record.state = 'stale';
      record.error = `${moved.path} changed since this draft was made. Ask the agent for the draft again.`;
      drop(record);
      return { ok: false, thread: record.thread, patch: cardOf(record), error: record.error };
    }
    for (const file of record.files) {
      file.after = textFor(file, unticked);
      mkdirSync(path.dirname(path.join(root, file.path)), { recursive: true });
      writeFileSync(path.join(root, file.path), file.after);
    }
    const threats = record.files.find((file) => file.path === THREAT_DOC);
    const branch = await branchOf(root);
    record.state = 'accepted';
    record.commit = branch === null ? null : { branch, message: commitMessage(record.files), sha: null, error: null };
    keep(record);
    drawn.delete(record.id);
    return {
      ok: true,
      thread: record.thread,
      patch: cardOf(record),
      ...(threats ? { threatModel: readThreats(threats.after, diskTree(root)) } : {}),
    };
  }

  function discard(id) {
    const record = need(id, 'open');
    record.state = 'discarded';
    drop(record);
    return { ok: true, thread: record.thread, patch: cardOf(record) };
  }

  async function commit(id, message) {
    const record = need(id, 'accepted');
    if (!record.commit || record.commit.sha) {
      throw new PetError(409, 'There is nothing to commit for this draft.');
    }
    const said = typeof message === 'string' ? message.trim() : '';
    const done = await commitFiles(
      root,
      record.files.map((file) => file.path),
      said || record.commit.message,
    );
    if (!done.ok) {
      record.commit = { ...record.commit, message: done.message ?? record.commit.message, error: done.error };
      keep(record);
      return { ok: false, thread: record.thread, patch: cardOf(record), error: done.error };
    }
    record.state = 'committed';
    record.commit = { ...record.commit, message: done.message, sha: done.sha, error: null };
    drop(record);
    return { ok: true, thread: record.thread, patch: cardOf(record) };
  }

  return { build, open, full, sheet, accept, discard, commit };
}
