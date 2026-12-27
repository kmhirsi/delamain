import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentFileRoute, definitionErrors, saveAgentFile } from './webui-agent-file.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const NAME = 'swarm-coder';

const textOf = (name, { description = 'Ticket-swarm worker. Writes the source.', model = 'haiku', body } = {}) =>
  `---\nname: ${name}\ndescription: ${description}\nmodel: ${model}\n---\n\n${body ?? `# ${name}\n\nYou write code.\n`}`;

function tempDir(t, prefix = 'agent-file-') {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => removeLater(dir));
  return dir;
}

function repo(t, { dir = '.claude/agents', text = textOf(NAME) } = {}) {
  const root = tempDir(t);
  mkdirSync(path.join(root, dir), { recursive: true });
  writeFileSync(path.join(root, dir, `${NAME}.md`), text);
  return root;
}

const fileIn = (root, dir = '.claude/agents') => path.join(root, dir, `${NAME}.md`);
const read = (root, dir) => readFileSync(fileIn(root, dir), 'utf8');

test('the definitions of this repo are valid', () => {
  const names = readdirSync(path.join(REPO, 'agents')).filter((f) => f.endsWith('.md'));
  assert.ok(names.length > 0);
  for (const file of names) {
    const text = readFileSync(path.join(REPO, 'agents', file), 'utf8');
    assert.deepEqual(definitionErrors(file.slice(0, -'.md'.length), text), [], file);
  }
});

test('a wrong text names each wrong field', () => {
  const errorsOf = (text, name = NAME) => definitionErrors(name, text).join('\n');
  assert.match(errorsOf(textOf(NAME), 'Coder'), /The name is "swarm-"/u);
  assert.match(errorsOf(''), /empty/u);
  assert.match(errorsOf('# No frontmatter\n'), /frontmatter block/u);
  assert.match(errorsOf(textOf('swarm-other')), /name in the frontmatter must be "swarm-coder"/u);
  assert.match(errorsOf(textOf(NAME, { description: '' })), /needs a description/u);
  assert.match(errorsOf(textOf(NAME, { description: 'Does this: that.' })), /double quotes/u);
  assert.match(errorsOf(textOf(NAME, { model: 'gpt' })), /model in the frontmatter is one of haiku, sonnet, opus/u);
  assert.match(errorsOf(textOf(NAME, { body: '\n' })), /needs a prompt/u);
  assert.match(errorsOf(textOf(NAME).replace('model: haiku', 'model: haiku\nthis is no key')), /is not "key: value"/u);
  assert.match(errorsOf(`${textOf(NAME)}${'x'.repeat(100_001)}`), /longer than 100000/u);
});

test('a description in double quotes, a list and Windows line ends are valid', () => {
  const quoted = textOf(NAME, { description: '"Does this: that."' });
  assert.deepEqual(definitionErrors(NAME, quoted), []);
  const listed = textOf(NAME).replace('model: haiku', 'model: haiku\ntools:\n  - Read\n  - Grep');
  assert.deepEqual(definitionErrors(NAME, listed), []);
  assert.deepEqual(definitionErrors(NAME, textOf(NAME).replaceAll('\n', '\r\n')), []);
});

test('a dry run gives the diff and writes nothing', (t) => {
  const root = repo(t);
  const before = read(root);
  const after = before.replace('You write code.', 'You write code and docs.');

  const done = saveAgentFile({ root, name: NAME, text: after, dryRun: true });

  assert.deepEqual(done.errors, []);
  assert.match(done.diff, /^--- a\/\.claude\/agents\/swarm-coder\.md$/mu);
  assert.match(done.diff, /^-You write code\.$/mu);
  assert.match(done.diff, /^\+You write code and docs\.$/mu);
  assert.equal(read(root), before);
});

test('a save with no error writes the file, and leaves no other file', (t) => {
  const root = repo(t);
  const after = read(root).replace('You write code.', 'You write code and docs.');

  const done = saveAgentFile({ root, name: NAME, text: after, dryRun: false });

  assert.deepEqual(done.errors, []);
  assert.notEqual(done.diff, '');
  assert.equal(read(root), after);
  assert.deepEqual(readdirSync(path.join(root, '.claude', 'agents')), [`${NAME}.md`]);
});

test('a save with an error writes nothing and still gives the diff', (t) => {
  const root = repo(t);
  const before = read(root);

  const done = saveAgentFile({ root, name: NAME, text: before.replace('name: swarm-coder', 'name: x'), dryRun: false });

  assert.equal(done.errors.length, 1);
  assert.match(done.diff, /^\+name: x$/mu);
  assert.equal(read(root), before);
});

test('a file with Windows line ends keeps them, and the same text has no diff', (t) => {
  const root = repo(t, { text: textOf(NAME).replaceAll('\n', '\r\n') });

  const same = saveAgentFile({ root, name: NAME, text: textOf(NAME), dryRun: false });
  assert.deepEqual(same, { errors: [], diff: '', file: `.claude/agents/${NAME}.md` });

  saveAgentFile({ root, name: NAME, text: textOf(NAME, { model: 'opus' }), dryRun: false });
  assert.equal(read(root), textOf(NAME, { model: 'opus' }).replaceAll('\n', '\r\n'));
});

test('an agent with no definition file is refused: a new one is for POST /agents/new', (t) => {
  const root = repo(t);
  const done = saveAgentFile({ root, name: 'swarm-new', text: textOf('swarm-new'), dryRun: false });
  assert.equal(done.status, 404);
  assert.deepEqual(readdirSync(path.join(root, '.claude', 'agents')), [`${NAME}.md`]);
  assert.equal(saveAgentFile({ root, name: '../x', text: 'x', dryRun: false }).status, 400);
  assert.equal(saveAgentFile({ root, name: 'orchestrator', text: 'x', dryRun: false }).status, 400);
});

test('a definition only in agents/ is saved there', (t) => {
  const root = repo(t, { dir: 'agents' });
  const done = saveAgentFile({ root, name: NAME, text: textOf(NAME, { model: 'sonnet' }), dryRun: false });
  assert.deepEqual(done.errors, []);
  assert.match(done.diff, /^--- a\/agents\/swarm-coder\.md$/mu);
  assert.equal(read(root, 'agents'), textOf(NAME, { model: 'sonnet' }));
});

function link(target, at, type) {
  try {
    symlinkSync(target, at, type);
    return true;
  } catch {
    return false;
  }
}

test('a definition that is a link into the repo: the target changes and the link stays', (t) => {
  const root = repo(t, { dir: 'agents' });
  mkdirSync(path.join(root, '.claude', 'agents'), { recursive: true });
  if (!link(fileIn(root, 'agents'), fileIn(root), 'file')) {
    t.diagnostic('no file link on this system');
    return;
  }
  const done = saveAgentFile({ root, name: NAME, text: textOf(NAME, { model: 'opus' }), dryRun: false });
  assert.deepEqual(done.errors, []);
  assert.equal(read(root, 'agents'), textOf(NAME, { model: 'opus' }));
  assert.equal(read(root), textOf(NAME, { model: 'opus' }));
  assert.deepEqual(readdirSync(path.join(root, 'agents')), [`${NAME}.md`]);
});

test('a link that leaves the repo is refused and its target stays', (t) => {
  const outside = tempDir(t, 'agent-file-outside-');
  writeFileSync(path.join(outside, `${NAME}.md`), textOf(NAME));
  const root = tempDir(t);
  mkdirSync(path.join(root, '.claude'));
  if (!link(outside, path.join(root, '.claude', 'agents'), 'junction')) {
    t.diagnostic('no folder link on this system');
    return;
  }
  const done = saveAgentFile({ root, name: NAME, text: textOf(NAME, { model: 'opus' }), dryRun: false });
  assert.equal(done.status, 403);
  assert.equal(readFileSync(path.join(outside, `${NAME}.md`), 'utf8'), textOf(NAME));
});

async function serve(t, root, changed) {
  const route = agentFileRoute({ root, changed });
  const server = createServer((req, res) => void route(req, res));
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

async function post(url, body, origin = url) {
  const response = await fetch(`${url}/agent-file`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10e3),
  });
  return { status: response.status, json: await response.json().catch(() => null) };
}

test('POST /agent-file answers { errors, diff, file }, and tells the page after a write only', async (t) => {
  const root = repo(t);
  let changes = 0;
  const url = await serve(t, root, () => {
    changes += 1;
  });
  const text = textOf(NAME, { model: 'opus' });

  const dry = await post(url, { name: NAME, text, dryRun: true });
  assert.equal(dry.status, 200);
  assert.deepEqual(Object.keys(dry.json).toSorted(), ['diff', 'errors', 'file']);
  assert.equal(changes, 0);

  const bad = await post(url, { name: NAME, text: 'no frontmatter', dryRun: false });
  assert.equal(bad.status, 200);
  assert.equal(bad.json.errors.length, 1);
  assert.equal(changes, 0);

  const saved = await post(url, { name: NAME, text, dryRun: false });
  assert.deepEqual(saved.json.errors, []);
  assert.equal(changes, 1);
  assert.equal(read(root), text);
});

test('POST /agent-file refuses another origin, a missing field and an unknown agent', async (t) => {
  const root = repo(t);
  const url = await serve(t, root);
  const text = textOf(NAME, { model: 'opus' });

  assert.equal((await post(url, { name: NAME, text, dryRun: false }, 'http://evil.example')).status, 403);
  assert.equal((await post(url, { name: NAME, text })).status, 400);
  assert.equal((await post(url, { name: NAME, dryRun: true })).status, 400);
  assert.equal((await post(url, { name: 'swarm-none', text, dryRun: true })).status, 404);
  assert.equal(read(root), textOf(NAME));
});

test('a change of an agent of the package is written into the repo, and the package keeps its own', (t) => {
  const root = tempDir(t);
  const text = textOf('swarm-tester', { body: '# Tester\n\nOurs.\n' });
  const shown = saveAgentFile({ root, name: 'swarm-tester', text, dryRun: true });
  assert.deepEqual(shown.errors, []);
  assert.equal(shown.file, '.claude/agents/swarm-tester.md');
  assert.ok(shown.diff);
  assert.deepEqual(readdirSync(root), []);
  const packaged = readFileSync(path.join(REPO, 'agents', 'swarm-tester.md'), 'utf8');
  saveAgentFile({ root, name: 'swarm-tester', text, dryRun: false });
  assert.equal(readFileSync(path.join(root, '.claude', 'agents', 'swarm-tester.md'), 'utf8'), text);
  assert.equal(readFileSync(path.join(REPO, 'agents', 'swarm-tester.md'), 'utf8'), packaged);
});
