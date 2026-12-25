import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { enterPrivate } from './state.mjs';
import { syncDocs } from './sync.mjs';
import { storeDirOf } from './store.mjs';
import { SwarmAgents } from '../runner/loop/agentrun.mjs';
import { SwarmLand } from '../runner/merge/land.mjs';
import { removeWorktree } from '../runner/worktrees/deps.mjs';
import { architectureOf, checkoutFiles, recordArchitecture } from '../health/architecture/architecture.mjs';
import { execFile } from '../health/registry/shared.mjs';
import { petSessions } from '../webui/pet/pet-session.mjs';
import { checkAttach } from '../webui/pet/pet-prompt.mjs';
import { git, read, SHARED, teamRepo, write } from '../fixtures/private-repos.mjs';

const MAP = 'docs/MAP.md';
const mapOf = (part) => `# Map\n\n## ${part}\n\nThe app. \`src/app.js\`.\n`;

function privateRepo(t) {
  const repos = teamRepo(t);
  enterPrivate(repos.mine, { sharedRepo: SHARED });
  const tree = (name) => {
    const dir = path.join(repos.top, name);
    git(repos.mine, 'worktree', 'add', '-q', dir, '-b', `ticket/${name}`);
    return dir;
  };
  return { ...repos, tree, stored: (file) => read(storeDirOf(repos.mine), file) };
}

function agents(root, run) {
  const said = [];
  const swarm = Object.assign(Object.create(SwarmAgents.prototype), {
    root,
    sw: { agentTimeoutMin: 1, allow: [] },
    agentTier: () => ({ model: 'm', effort: 'low' }),
    providerFor: () => ({ id: 'claude' }),
    binOf: () => 'agent',
    agentArgs: () => [],
    readStaleUsage: async () => {},
    holdStart: async () => 0,
    newStreamFile: () => path.join(root, '.claude', 'stream'),
    guardSnapshot: () => null,
    runCli: async (file, args, { cwd }) => {
      run(cwd);
      return { code: 0, out: '' };
    },
    reportChanges: () => {},
    reportEnded: () => {},
    logUsage: () => {},
    takeResult: () => ({ structured: true }),
    accept: () => 'ok',
    emit: (line) => said.push(line),
  });
  const runIn = (cwd) => swarm.runAgent({ role: 'swarm-coder', n: 1, cwd, tier: {}, prompt: 'go' });
  return { runIn, said };
}

test('an agent run gets your docs and gives its edits to the next one, in no commit', async (t) => {
  const { mine, tree, stored } = privateRepo(t);
  write(mine, MAP, mapOf('App'));
  const first = tree('first');
  let seen = null;
  await agents(mine, (cwd) => {
    seen = read(cwd, MAP);
    write(cwd, MAP, mapOf('Service'));
  }).runIn(first);
  assert.equal(seen, mapOf('App'));
  assert.equal(stored(MAP), mapOf('Service'));
  assert.equal(read(mine, MAP), mapOf('Service'));
  const second = tree('second');
  await agents(mine, (cwd) => {
    seen = read(cwd, MAP);
  }).runIn(second);
  assert.equal(seen, mapOf('Service'));
  assert.equal(git(mine, 'log', '--all', '--format=%H', '--', MAP), '');
});

test('removing a worktree keeps the doc edits made in it', (t) => {
  const { mine, tree, stored } = privateRepo(t);
  write(mine, MAP, mapOf('App'));
  syncDocs(mine);
  const dir = tree('gone');
  syncDocs(mine, dir);
  write(dir, MAP, mapOf('Kept'));
  assert.equal(removeWorktree(mine, null, dir), true);
  assert.equal(stored(MAP), mapOf('Kept'));
});

test('a swarm log in a private folder is saved and not committed', (t) => {
  const { mine, tree, stored } = privateRepo(t);
  const merge = tree('merge');
  const before = git(merge, 'rev-parse', 'HEAD');
  const land = Object.assign(Object.create(SwarmLand.prototype), {
    root: mine,
    sw: { log: 'docs/agents/swarm-log.md' },
    t: () => ({ rows: ['| #1 | 1 | tier1 | pass | - |'] }),
  });
  land.commitLog(1, merge);
  assert.match(stored('docs/agents/swarm-log.md'), /# Swarm log[\s\S]*\| #1 \|/u);
  assert.equal(git(merge, 'rev-parse', 'HEAD'), before);
});

const firstPart = (snapshot) => snapshot.parts[0].name;

test('the architecture of your files and of a commit reads your private map', async (t) => {
  const { mine } = privateRepo(t);
  write(mine, MAP, mapOf('Mine'));
  assert.ok((await checkoutFiles(mine, execFile)).includes(MAP));
  const sha = git(mine, 'rev-parse', 'HEAD');
  assert.equal(firstPart(await architectureOf(mine, { exec: execFile, sha })), 'Mine');
  assert.equal(firstPart(await recordArchitecture({ root: mine, exec: execFile, sha })), 'Mine');
  write(mine, MAP, mapOf('Changed'));
  assert.equal(firstPart(await recordArchitecture({ root: mine, exec: execFile, sha })), 'Changed');
});

test('a chat turn saves your docs when it starts and when it ends', async (t) => {
  const { mine, stored } = privateRepo(t);
  write(mine, MAP, mapOf('Before'));
  let child = null;
  const pet = petSessions({
    root: mine,
    bin: 'claude',
    passport: () => Promise.reject(new Error('none')),
    spawn: () => {
      child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        kill: () => {},
      });
      return child;
    },
  });
  await pet.send({ id: null, text: 'Update the map', attach: checkAttach({}), settings: {} });
  assert.equal(stored(MAP), mapOf('Before'));
  write(mine, MAP, mapOf('After'));
  child.stdout.write(`${JSON.stringify({ type: 'result', subtype: 'success' })}\n`);
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(stored(MAP), mapOf('After'));
});
