import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runInit } from './init.mjs';
import { parseGitHubRemote, runSetup } from './setup.mjs';

const PKG_ROOT = path.resolve(import.meta.dirname, '..');

const EXPECTED_CREATED_FILES = [
  'docs/agents/issue-tracker.md',
  'docs/agents/triage-labels.md',
  'docs/agents/domain.md',
  'CLAUDE.md',
  'docs/MAP.md',
  'GLOSSARY.md',
];

const PROTECTED_DOCS = [
  'CLAUDE.md',
  'docs/MAP.md',
  'GLOSSARY.md',
  'docs/agents/issue-tracker.md',
  'docs/agents/triage-labels.md',
  'docs/agents/domain.md',
];

function makeTempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'delamain-setup-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function normalizeRelPath(entry, root) {
  const rel = path.isAbsolute(entry) ? path.relative(root, entry) : entry;
  return rel.replaceAll('\\', '/').replace(/^\.\//u, '');
}

function makeDeps(root, options = {}) {
  const {
    remoteUrl = 'https://github.com/acme/widget.git',
    existingLabels = [],
    health = { checks: [], done: 22, total: 25, blocking: 0 },
  } = options;

  const execCalls = [];
  const initCalls = [];
  const boardCalls = [];
  const checkCalls = [];
  const logs = [];

  const exec = (cmd, args = [], opts) => {
    execCalls.push({ cmd, args: [...args], opts });

    if (cmd === 'git') {
      if (args.includes('get-url') || args.includes('remote.origin.url')) {
        return `${remoteUrl}\n`;
      }
      if (args.includes('--show-toplevel')) {
        return `${root}\n`;
      }
      return '';
    }

    if (cmd === 'gh') {
      if (args[0] === 'label' && args[1] === 'list') {
        return JSON.stringify(existingLabels.map((name) => ({ name })));
      }
      if (args[0] === 'label' && args[1] === 'create') {
        return '';
      }
      if (args[0] === 'auth') {
        return "github.com\n  - Token scopes: 'project', 'repo'\n";
      }
      return '';
    }

    return '';
  };

  const deps = {
    exec,
    runInit: (argv) => {
      initCalls.push([...argv]);
    },
    initBoard: (opts) => {
      boardCalls.push(opts);
      return { owner: opts?.owner, number: opts?.number ?? 1, repo: opts?.repo };
    },
    runChecks: (opts) => {
      checkCalls.push(opts);
      return health;
    },
    log: (line = '') => {
      logs.push(String(line));
    },
  };

  return { deps, execCalls, initCalls, boardCalls, checkCalls, logs };
}

void test('parseGitHubRemote parses HTTPS and SSH GitHub URLs and rejects non-GitHub/invalid URLs', () => {
  const expected = { owner: 'octocat', repo: 'hello-world', fullName: 'octocat/hello-world' };

  assert.deepEqual(parseGitHubRemote('https://github.com/octocat/hello-world.git'), expected);
  assert.deepEqual(parseGitHubRemote('https://github.com/octocat/hello-world'), expected);
  assert.deepEqual(parseGitHubRemote('git@github.com:octocat/hello-world.git'), expected);
  assert.deepEqual(parseGitHubRemote('ssh://git@github.com/octocat/hello-world.git'), expected);

  assert.equal(parseGitHubRemote('https://gitlab.com/octocat/hello-world.git'), null);
  assert.equal(parseGitHubRemote('git@bitbucket.org:octocat/hello-world.git'), null);
  assert.equal(parseGitHubRemote('https://github.com/octocat'), null);
  assert.equal(parseGitHubRemote('not-a-url'), null);
  assert.equal(parseGitHubRemote(''), null);
});

const fail = () => {
  throw new Error('setup ran');
};

void test('setup --help prints its options and sets nothing up', async (t) => {
  const root = makeTempDir(t);
  const lines = [];
  await runSetup(['--help', '--root', root], { log: (line) => lines.push(line), exec: fail, runInit: fail });
  assert.match(lines.join('\n'), /--skip-board/u);
  assert.equal(existsSync(path.join(root, 'CLAUDE.md')), false);
});

void test('delamain --help lists setup command', () => {
  const cliPath = path.join(PKG_ROOT, 'bin', 'cli.mjs');
  const res = spawnSync(process.execPath, [cliPath, '--help'], { encoding: 'utf8' });

  assert.equal(res.status, 0, `expected exit 0, got ${res.status}: ${res.stderr}`);
  assert.match(res.stdout, /delamain\s+setup\b/u, `expected --help to list setup, got:\n${res.stdout}`);
});

void test('runSetup creates missing docs, runs init/labels/board/checks, and returns summary', async (t) => {
  const root = makeTempDir(t);
  const { deps, execCalls, initCalls, boardCalls, checkCalls } = makeDeps(root, {
    remoteUrl: 'https://github.com/acme/widget.git',
    health: { checks: [], done: 24, total: 25, blocking: 0 },
  });

  const result = await runSetup(['--root', root], deps);

  for (const relPath of EXPECTED_CREATED_FILES) {
    const absPath = path.join(root, relPath);
    assert.equal(existsSync(absPath), true, `expected ${relPath} to be created`);
    assert.ok(readFileSync(absPath, 'utf8').trim().length > 0, `expected ${relPath} to be non-empty`);
  }

  assert.equal(existsSync(path.join(root, '.mcp.json')), false, 'setup writes no .mcp.json');

  assert.equal(initCalls.length, 1, 'runInit should be invoked once');
  assert.ok(initCalls[0].includes('--root') && initCalls[0].includes(root), 'runInit should receive --root');

  const labelCreateCalls = execCalls.filter(
    (call) => call.cmd === 'gh' && call.args.includes('label') && call.args.includes('create'),
  );
  assert.ok(labelCreateCalls.length > 0, 'setup should create triage labels via gh label create');

  assert.equal(boardCalls.length, 1, 'initBoard should be invoked once');
  assert.equal(boardCalls[0].owner, 'acme');
  assert.equal(boardCalls[0].repo, 'acme/widget');

  assert.equal(checkCalls.length, 1, 'runChecks should be invoked once');

  assert.equal(result.done, 24);
  assert.equal(result.total, 25);
  assert.equal(result.blocking, 0);
  assert.ok(Array.isArray(result.created), 'result.created should be an array');
  assert.ok(Array.isArray(result.skipped), 'result.skipped should be an array');

  const createdSet = new Set(result.created.map((p) => normalizeRelPath(p, root)));
  for (const relPath of EXPECTED_CREATED_FILES) {
    assert.equal(createdSet.has(relPath), true, `expected ${relPath} in result.created`);
  }
});

void test('runSetup defaults to copy mode and forwards --link to runInit when requested', async (t) => {
  const copyRoot = makeTempDir(t);
  const copyMock = makeDeps(copyRoot);
  await runSetup(['--root', copyRoot], copyMock.deps);

  assert.equal(copyMock.initCalls.length, 1);
  assert.equal(copyMock.initCalls[0].includes('--link'), false, 'default mode should not pass --link to runInit');

  const linkRoot = makeTempDir(t);
  const linkMock = makeDeps(linkRoot);
  await runSetup(['--root', linkRoot, '--link'], linkMock.deps);

  assert.equal(linkMock.initCalls.length, 1);
  assert.equal(linkMock.initCalls[0].includes('--link'), true, '--link should be forwarded to runInit');
});

void test('runSetup is idempotent and never overwrites existing docs', async (t) => {
  const root = makeTempDir(t);
  const sentinels = new Map();

  for (const relPath of PROTECTED_DOCS) {
    const absPath = path.join(root, relPath);
    mkdirSync(path.dirname(absPath), { recursive: true });
    const content = `CUSTOM SENTINEL FOR ${relPath}\n`;
    writeFileSync(absPath, content, 'utf8');
    sentinels.set(relPath, content);
  }

  const firstMock = makeDeps(root);
  const firstResult = await runSetup(['--root', root], firstMock.deps);

  const firstCreated = new Set(firstResult.created.map((p) => normalizeRelPath(p, root)));
  const firstSkipped = new Set(firstResult.skipped.map((p) => normalizeRelPath(p, root)));

  for (const [relPath, expectedContent] of sentinels) {
    assert.equal(readFileSync(path.join(root, relPath), 'utf8'), expectedContent, `${relPath} must not be overwritten`);
    assert.equal(firstCreated.has(relPath), false, `${relPath} must not be listed in created`);
    assert.equal(firstSkipped.has(relPath), true, `${relPath} must be listed in skipped`);
  }

  const secondMock = makeDeps(root);
  const secondResult = await runSetup(['--root', root], secondMock.deps);

  const secondCreated = new Set(secondResult.created.map((p) => normalizeRelPath(p, root)));
  const secondSkipped = new Set(secondResult.skipped.map((p) => normalizeRelPath(p, root)));

  for (const [relPath, expectedContent] of sentinels) {
    assert.equal(
      readFileSync(path.join(root, relPath), 'utf8'),
      expectedContent,
      `${relPath} must remain intact on second run`,
    );
    assert.equal(secondCreated.has(relPath), false, `${relPath} must not be in created on second run`);
    assert.equal(secondSkipped.has(relPath), true, `${relPath} must be in skipped on second run`);
  }
});

void test('runSetup honors --skip-board and --project <number> flags', async (t) => {
  const skipBoardRoot = makeTempDir(t);
  const skipBoardMock = makeDeps(skipBoardRoot);
  await runSetup(['--root', skipBoardRoot, '--skip-board'], skipBoardMock.deps);

  assert.equal(skipBoardMock.boardCalls.length, 0, '--skip-board should skip initBoard');
  assert.equal(skipBoardMock.initCalls.length, 1, 'runInit should still run with --skip-board');
  assert.equal(skipBoardMock.checkCalls.length, 1, 'runChecks should still run with --skip-board');

  const projectRoot = makeTempDir(t);
  const projectMock = makeDeps(projectRoot);
  await runSetup(['--root', projectRoot, '--project', '42'], projectMock.deps);

  assert.equal(projectMock.boardCalls.length, 1, '--project should invoke initBoard');
  assert.equal(Number(projectMock.boardCalls[0].number), 42, 'initBoard should receive project number 42');
  assert.ok(!projectMock.boardCalls[0].create, 'initBoard should not create a new project when --project is given');
});

void test('runSetup rejects invalid --target values', async (t) => {
  const root = makeTempDir(t);
  const { deps } = makeDeps(root);

  await assert.rejects(
    () => runSetup(['--target', 'bogus', '--root', root], deps),
    (err) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /bogus/u);
      assert.match(err.message, /claude/iu);
      assert.match(err.message, /antigravity/iu);
      assert.match(err.message, /all/iu);
      return true;
    },
  );
});

function realInitDeps(root) {
  const { deps } = makeDeps(root);
  const probes = { hasCli: () => true, findClaude: () => 'claude', checkGhAuth: () => ({ ok: true }) };
  return { ...deps, runInit: (argv) => runInit(argv, { ...probes, log: () => {} }) };
}

const mcpServersOf = (root) =>
  JSON.parse(readFileSync(path.join(root, '.agents', 'mcp_config.json'), 'utf8')).mcpServers;

const writeProjectMcp = (root) =>
  writeFileSync(path.join(root, '.mcp.json'), JSON.stringify({ mcpServers: { notes: { command: 'notes-mcp' } } }));

void test('delamain --help names the antigravity target', () => {
  const res = spawnSync(process.execPath, [path.join(PKG_ROOT, 'bin', 'cli.mjs'), '--help'], { encoding: 'utf8' });

  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /antigravity/u);
});

void test('runSetup --target antigravity gives agy the skills, rules and the servers of .mcp.json', async (t) => {
  const root = makeTempDir(t);
  writeProjectMcp(root);

  await runSetup(['--target', 'antigravity', '--root', root], realInitDeps(root));

  assert.equal(existsSync(path.join(root, '.agents', 'skills', 'ticket-swarm', 'SKILL.md')), true);
  assert.equal(existsSync(path.join(root, 'AGENTS.md')), true);
  assert.equal(mcpServersOf(root).notes?.command, 'notes-mcp');
  assert.equal(existsSync(path.join(root, '.claude', 'skills')), false, 'no Claude skills');
  for (const role of ['coder', 'tester', 'reviewer', 'merger', 'optimizer']) {
    assert.equal(existsSync(path.join(root, '.claude', 'agents', `swarm-${role}.md`)), true, `swarm-${role} agent`);
  }
});

void test('rerunning runSetup --target antigravity keeps the rules and MCP edits of the user', async (t) => {
  const root = makeTempDir(t);
  writeProjectMcp(root);
  await runSetup(['--target', 'antigravity', '--root', root], realInitDeps(root));

  writeFileSync(path.join(root, 'AGENTS.md'), 'my rules\n');
  const servers = { ...mcpServersOf(root), mine: { command: 'my-server' } };
  writeFileSync(path.join(root, '.agents', 'mcp_config.json'), JSON.stringify({ mcpServers: servers }));

  await runSetup(['--target', 'antigravity', '--root', root], realInitDeps(root));

  assert.equal(readFileSync(path.join(root, 'AGENTS.md'), 'utf8'), 'my rules\n');
  assert.deepEqual(mcpServersOf(root).mine, { command: 'my-server' });
});

test('no text sends a reader to the npm package named delamain, which belongs to someone else', () => {
  const devDependencyDocs = new Set(['README.md', 'skills/setup-khalil-skills/SKILL.md']);
  const listed = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '*.md', '*.mjs', '*.json'], {
    cwd: PKG_ROOT,
    encoding: 'utf8',
  });
  assert.equal(listed.status, 0, listed.stderr);
  const files = listed.stdout.split('\n').filter((file) => file && existsSync(path.join(PKG_ROOT, file)));
  assert.ok(files.includes('README.md'));
  const wrong = files.filter((file) => {
    const text = readFileSync(path.join(PKG_ROOT, file), 'utf8');
    const installs = /\bnpm\s+(?:i|install|add)\s+(?:-\S+\s+)*delamain\b/u.test(text);
    const runs = /\bnpx\s+(?:-\S+\s+)*delamain\b/u.test(text);
    return installs || (runs && !devDependencyDocs.has(file));
  });
  assert.deepEqual(wrong, []);
  for (const file of devDependencyDocs) {
    assert.match(readFileSync(path.join(PKG_ROOT, file), 'utf8'), /npm (?:i|install) -g @kmhirsi\/delamain/u, file);
  }
  assert.equal(JSON.parse(readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8')).name, '@kmhirsi/delamain');
});

void test('--local writes the files and touches neither GitHub nor Health', async (t) => {
  const root = makeTempDir(t);
  const { deps, execCalls, boardCalls, checkCalls, initCalls } = makeDeps(root);
  await runSetup(['--root', root, '--local', '--no-agent'], deps);
  assert.ok(existsSync(path.join(root, 'docs', 'MAP.md')));
  assert.equal(initCalls.length, 1);
  assert.deepEqual(boardCalls, []);
  assert.deepEqual(checkCalls, []);
  assert.deepEqual(
    execCalls.filter(({ cmd }) => cmd === 'gh'),
    [],
  );
});

void test('--no-health makes the board and leaves the count out', async (t) => {
  const root = makeTempDir(t);
  const { deps, boardCalls, checkCalls } = makeDeps(root);
  await runSetup(['--root', root, '--no-health', '--no-agent'], deps);
  assert.equal(boardCalls.length, 1);
  assert.deepEqual(checkCalls, []);
});
