import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { THREAT_DOC } from '../../health/architecture-record.mjs';
import { commitMessage } from '../server/webui-repo-acts.mjs';
import { petDrafts } from './pet-drafts.mjs';

const MAP = '# Map\n\n## Notes\n\nKeeps the notes.\n\n- **Store**: saves notes. `src/store.mjs`\n';
const CSS = ':root {\n  --accent: #0969da;\n  --gap: 4px;\n}\n';
const STORY =
  "export default { id: 'home', story: 'Home', steps: [{ id: 'open', action: 'Open', caption: 'Home.' }] };\n";

function repo({ git = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'pet-drafts-'));
  const files = { 'docs/MAP.md': MAP, 'src/app.css': CSS, 'src/store.mjs': 'export const a = 1;\n' };
  for (const [file, text] of Object.entries({ ...files, 'journeys/stories/home.mjs': STORY })) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  const run = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  if (git) {
    run('init', '-q', '-b', 'main');
    run('config', 'user.email', 'owner@example.com');
    run('config', 'user.name', 'Owner');
    run('config', 'core.autocrlf', 'false');
    run('add', '.');
    run('commit', '-q', '-m', 'first');
  }
  const dir = path.join(root, '.claude', 'swarm', 'pet');
  return { root, dir, run, drafts: petDrafts({ root, dir, now: () => 5 }) };
}

const rename = (to) => ({
  view: 'codebase',
  title: `Rename the part to ${to}`,
  files: [{ path: 'docs/MAP.md', edits: [{ old: '## Notes', new: `## ${to}` }] }],
});
const warmer = {
  view: 'ui',
  title: 'A warmer accent',
  files: [{ path: 'src/app.css', edits: [{ old: '#0969da', new: '#bc4c00' }] }],
};
const text = (root, file) => readFileSync(path.join(root, file), 'utf8');

describe('the commit message of a draft', () => {
  it('names the files the way a host does for an edit made on its site', () => {
    assert.equal(commitMessage([{ path: 'docs/MAP.md', fresh: false }]), 'Update MAP.md');
    assert.equal(commitMessage([{ path: 'journeys/stories/sync.mjs', fresh: true }]), 'Create sync.mjs');
    const two = [
      { path: 'docs/MAP.md', fresh: false },
      { path: 'docs/STORIES.md', fresh: true },
    ];
    assert.equal(commitMessage(two), 'Update MAP.md and STORIES.md');
    assert.equal(commitMessage([...two, { path: 'a.css', fresh: false }]), 'Update 3 files');
  });
});

describe('the drafts of the chat', () => {
  it('makes a draft with its diff and its facts, and writes nothing', async () => {
    const { root, dir, drafts } = repo();
    const made = await drafts.build({ thread: 't1', id: 'd1', input: rename('Notebook') });
    assert.equal(made.patch.state, 'open');
    assert.deepEqual(made.replaced, []);
    const [file] = made.patch.files;
    assert.deepEqual([file.path, file.fresh], ['docs/MAP.md', false]);
    assert.deepEqual([file.edit.mode, file.edit.added, file.edit.removed, file.edit.cut], ['edit', 1, 1, false]);
    assert.deepEqual(file.edit.hunks, [
      { old: 1, new: 1, lines: [' # Map', ' ', '-## Notes', '+## Notebook', ' ', ' Keeps the notes.', ' '] },
    ]);
    assert.deepEqual(made.patch.facts, [{ tone: 'blue', text: '1 part renamed' }]);
    assert.equal(text(root, 'docs/MAP.md'), MAP);
    assert.deepEqual(drafts.open(), [
      { id: 'd1', thread: 't1', view: 'codebase', title: 'Rename the part to Notebook', at: 5 },
    ]);
    assert.deepEqual(readdirSync(path.join(dir, 'drafts')), ['d1.json']);
  });

  it('answers a call that cannot be a draft with the reason, as a failed card', async () => {
    const { drafts } = repo();
    const bad = await drafts.build({ thread: 't1', id: 'd1', input: { ...warmer, view: 'codebase' } });
    assert.equal(bad.patch.state, 'failed');
    assert.match(bad.patch.error, /not a file of the Architecture view/u);
    assert.equal((await drafts.build({ thread: 't1', id: '../x', input: warmer })).patch.state, 'failed');
    assert.deepEqual(drafts.open(), []);
  });

  it('keeps one open draft for each view: a newer one replaces the older, in any chat', async () => {
    const { drafts } = repo();
    await drafts.build({ thread: 't1', id: 'd1', input: rename('Notebook') });
    await drafts.build({ thread: 't1', id: 'd2', input: warmer });
    const again = await drafts.build({ thread: 't2', id: 'd3', input: rename('Journal') });
    assert.deepEqual(again.replaced, [{ thread: 't1', id: 'd1' }]);
    assert.deepEqual(
      drafts.open().map((draft) => draft.id),
      ['d2', 'd3'],
    );
    await assert.rejects(drafts.accept('d1'), { status: 409, message: /This draft is replaced/u });
  });

  it('gives the view what it draws for a draft', async () => {
    const calls = [];
    const draw = async (_root, input) => {
      calls.push(input);
      return { parts: ['Notebook'] };
    };
    const { root, dir } = repo();
    const drafts = petDrafts({ root, dir, draw });
    await drafts.build({ thread: 't1', id: 'd1', input: rename('Notebook') });
    await drafts.build({ thread: 't1', id: 'd2', input: warmer });
    const story = STORY.replace(
      "caption: 'Home.' }",
      "caption: 'Home.' }, { id: 'ask', action: 'Ask', caption: 'An answer.' }",
    );
    const step = {
      view: 'design',
      title: 'Add the ask step',
      files: [{ path: 'journeys/stories/home.mjs', text: story }],
    };
    await drafts.build({ thread: 't1', id: 'd3', input: step });
    const map = await drafts.full('d1');
    assert.deepEqual(map.preview, { name: 'map', drawn: { parts: ['Notebook'] } });
    assert.equal((await drafts.full('d1')).preview.drawn, map.preview.drawn);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].texts, { 'docs/MAP.md': MAP.replace('## Notes', '## Notebook') });
    assert.deepEqual((await drafts.full('d2')).preview, {
      tokens: [{ name: 'accent', where: ':root', before: '#0969da', after: '#bc4c00' }],
    });
    assert.deepEqual(drafts.sheet('d2', 'src/app.css'), {
      type: 'text/css; charset=utf-8',
      data: CSS.replace('#0969da', '#bc4c00'),
    });
    assert.throws(() => drafts.sheet('d2', 'other.css'), /no such stylesheet/u);
    const { preview } = await drafts.full('d3');
    assert.deepEqual(
      preview.story.steps.map((one) => [one.id, one.mark]),
      [
        ['open', 'same'],
        ['ask', 'new'],
      ],
    );
    await assert.rejects(drafts.full('nope'), { status: 404 });
  });

  it('writes the files on accept, and offers the commit with a plain message', async () => {
    const { root, dir, run, drafts } = repo();
    await drafts.build({ thread: 't1', id: 'd1', input: rename('Notebook') });
    const done = await drafts.accept('d1');
    assert.equal(done.ok, true);
    assert.equal(done.thread, 't1');
    assert.equal(done.patch.state, 'accepted');
    assert.deepEqual(done.patch.commit, { branch: 'main', message: 'Update MAP.md', sha: null, error: null });
    assert.equal(text(root, 'docs/MAP.md'), MAP.replace('## Notes', '## Notebook'));
    assert.deepEqual(drafts.open(), []);

    const later = petDrafts({ root, dir });
    writeFileSync(path.join(root, 'src/store.mjs'), 'export const a = 2;\n');
    const made = await later.commit('d1', '  Rename the\nNotes part ');
    assert.equal(made.ok, true);
    assert.equal(made.patch.state, 'committed');
    assert.equal(made.patch.commit.message, 'Rename the Notes part');
    assert.match(made.patch.commit.sha, /^[0-9a-f]{7,}$/u);
    assert.equal(run('log', '-1', '--format=%s').trim(), 'Rename the Notes part');
    assert.equal(run('show', '--name-only', '--format=', 'HEAD').trim(), 'docs/MAP.md');
    assert.match(run('status', '--porcelain'), /^ M src\/store\.mjs$/mu);
    assert.equal(existsSync(path.join(dir, 'drafts', 'd1.json')), false);
    await assert.rejects(later.commit('d1'), { status: 409 });
    await assert.rejects(petDrafts({ root, dir }).commit('d1'), { status: 404 });
  });

  it('commits a new file, and keeps the offer open when git refuses', async () => {
    const { root, run, drafts } = repo();
    const made = { view: 'design', title: 'A sync story', files: [{ path: 'journeys/stories/sync.mjs', text: STORY }] };
    await drafts.build({ thread: 't1', id: 'd1', input: made });
    const accepted = await drafts.accept('d1');
    assert.equal(accepted.patch.commit.message, 'Create sync.mjs');
    assert.deepEqual(accepted.patch.files[0].edit, {
      mode: 'new',
      added: 1,
      removed: 0,
      hunks: [{ old: null, new: 1, lines: [`+${STORY.trim()}`] }],
      cut: false,
    });
    mkdirSync(path.join(root, '.git', 'hooks'), { recursive: true });
    writeFileSync(path.join(root, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho "The check failed." >&2\nexit 1\n', {
      mode: 0o755,
    });
    const refused = await drafts.commit('d1');
    assert.equal(refused.ok, false);
    assert.equal(refused.patch.state, 'accepted');
    assert.match(refused.patch.commit.error, /The check failed\./u);
    writeFileSync(path.join(root, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    assert.equal((await drafts.commit('d1')).patch.state, 'committed');
    assert.equal(run('log', '-1', '--format=%s').trim(), 'Create sync.mjs');
  });

  it('writes a threat model only as the owner confirms it, without what was unticked', async () => {
    const { root, dir, run } = repo();
    const drafts = petDrafts({ root, dir, now: () => 5, draw: async (_root, { after }) => JSON.parse(after) });
    const one = {
      id: 'reads',
      title: 'Reads the notes',
      from: 'guest',
      to: 'notes',
      state: 'open',
      in: [{ file: 'src/store.mjs', line: 1, text: 'export const a = 1;' }],
      why: 'No lock.',
    };
    const model = {
      actors: [{ id: 'guest', name: 'A guest', holds: 'a bell to ring' }],
      assets: [
        { id: 'notes', name: 'The notes' },
        { id: 'name', name: 'Your good name' },
      ],
      threats: [one, { ...one, id: 'talks', to: 'name' }, { ...one, id: 'left-out' }],
    };
    const input = {
      view: 'codebase',
      title: 'First model',
      files: [{ path: THREAT_DOC, text: JSON.stringify(model) }],
    };
    const { patch } = await drafts.build({ thread: 't1', id: 'd1', input });
    assert.deepEqual([patch.state, patch.facts], ['open', [{ tone: 'green', text: '3 new threats' }]], patch.error);
    assert.equal(existsSync(path.join(root, THREAT_DOC)), false);
    const { preview } = await drafts.full('d1');
    assert.equal(preview.name, 'threats');
    assert.equal(preview.drawn.confirmed, null);
    const done = await drafts.accept('d1', { drop: ['name', '#left-out'] });
    assert.deepEqual([done.threatModel.state, done.threatModel.confirmedAt], ['confirmed', '1970-01-01']);
    const written = JSON.parse(text(root, THREAT_DOC));
    assert.deepEqual(
      [written.assets, written.threats].map((list) => list.map(({ id }) => id)),
      [['notes'], ['reads']],
    );
    assert.equal((await drafts.commit('d1')).patch.state, 'committed');
    assert.equal(run('show', '--name-only', '--format=', 'HEAD').trim(), THREAT_DOC);
  });

  it('refuses to write over a file that changed since the draft', async () => {
    const { root, drafts } = repo();
    await drafts.build({ thread: 't1', id: 'd1', input: rename('Notebook') });
    writeFileSync(path.join(root, 'docs/MAP.md'), `${MAP}\nMore.\n`);
    const done = await drafts.accept('d1');
    assert.equal(done.ok, false);
    assert.equal(done.patch.state, 'stale');
    assert.match(done.error, /docs\/MAP\.md changed since this draft was made/u);
    assert.equal(text(root, 'docs/MAP.md'), `${MAP}\nMore.\n`);
  });

  it('drops a discarded draft, and offers no commit outside a git repo', async () => {
    const { root, dir, drafts } = repo({ git: false });
    await drafts.build({ thread: 't1', id: 'd1', input: warmer });
    const gone = drafts.discard('d1');
    assert.equal(gone.patch.state, 'discarded');
    assert.equal(existsSync(path.join(dir, 'drafts', 'd1.json')), false);
    assert.equal(text(root, 'src/app.css'), CSS);
    await drafts.build({ thread: 't1', id: 'd2', input: warmer });
    assert.equal((await drafts.accept('d2')).patch.commit, null);
    await assert.rejects(drafts.commit('d2'), { status: 409, message: /nothing to commit/u });
  });
});
