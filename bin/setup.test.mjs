import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parseGitHubRemote, runSetup } from './setup.mjs';

const PKG_ROOT = path.resolve(import.meta.dirname, '..');

const EXPECTED_CREATED_FILES = [
  'docs/agents/issue-tracker.md',
  'docs/agents/triage-labels.md',
  'docs/agents/domain.md',
  'CLAUDE.md',
  'docs/MAP.md',
  'GLOSSARY.md',
  '.mcp.json',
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
    cccMissing = false,
    existingLabels = [],
    health = { checks: [], score: 88, blocking: 0 },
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

    if (cmd === 'ccc' || ((cmd === 'which' || cmd === 'where') && args.includes('ccc'))) {
      if (cccMissing) {
        throw Object.assign(new Error(`spawnSync ${cmd} ENOENT`), { code: 'ENOENT' });
      }
      return 'ok\n';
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

void test('delamain --help lists setup command', () => {
  const cliPath = path.join(PKG_ROOT, 'bin', 'cli.mjs');
  const res = spawnSync(process.execPath, [cliPath, '--help'], { encoding: 'utf8' });

  assert.equal(res.status, 0, `expected exit 0, got ${res.status}: ${res.stderr}`);
  assert.match(res.stdout, /delamain\s+setup\b/u, `expected --help to list setup, got:\n${res.stdout}`);
});

void test('runSetup creates missing docs and .mcp.json, runs init/labels/board/checks, and returns summary', async (t) => {
  const root = makeTempDir(t);
  const { deps, execCalls, initCalls, boardCalls, checkCalls } = makeDeps(root, {
    remoteUrl: 'https://github.com/acme/widget.git',
    health: { checks: [], score: 91, blocking: 0 },
  });

  const result = await runSetup(['--root', root], deps);

  for (const relPath of EXPECTED_CREATED_FILES) {
    const absPath = path.join(root, relPath);
    assert.equal(existsSync(absPath), true, `expected ${relPath} to be created`);
    assert.ok(readFileSync(absPath, 'utf8').trim().length > 0, `expected ${relPath} to be non-empty`);
  }

  assert.doesNotThrow(
    () => JSON.parse(readFileSync(path.join(root, '.mcp.json'), 'utf8')),
    '.mcp.json should be valid JSON',
  );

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

  assert.equal(result.score, 91);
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

  // Re-running setup a second time should also preserve all files and list them in skipped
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

void test('runSetup skips missing optional ccc cleanly without failing', async (t) => {
  const root = makeTempDir(t);
  const { deps, initCalls, boardCalls, checkCalls } = makeDeps(root, {
    cccMissing: true,
    health: { checks: [], score: 80, blocking: 0 },
  });

  const result = await runSetup(['--root', root], deps);

  assert.equal(result.score, 80);
  assert.equal(result.blocking, 0);
  assert.equal(initCalls.length, 1);
  assert.equal(boardCalls.length, 1);
  assert.equal(checkCalls.length, 1);
});

void test('runSetup honors --skip-board, --project <number>, and --no-search flags', async (t) => {
  // --skip-board skips initBoard
  const skipBoardRoot = makeTempDir(t);
  const skipBoardMock = makeDeps(skipBoardRoot);
  await runSetup(['--root', skipBoardRoot, '--skip-board'], skipBoardMock.deps);

  assert.equal(skipBoardMock.boardCalls.length, 0, '--skip-board should skip initBoard');
  assert.equal(skipBoardMock.initCalls.length, 1, 'runInit should still run with --skip-board');
  assert.equal(skipBoardMock.checkCalls.length, 1, 'runChecks should still run with --skip-board');

  // --project <number> passes existing project number to initBoard
  const projectRoot = makeTempDir(t);
  const projectMock = makeDeps(projectRoot);
  await runSetup(['--root', projectRoot, '--project', '42'], projectMock.deps);

  assert.equal(projectMock.boardCalls.length, 1, '--project should invoke initBoard');
  assert.equal(Number(projectMock.boardCalls[0].number), 42, 'initBoard should receive project number 42');
  assert.ok(!projectMock.boardCalls[0].create, 'initBoard should not create a new project when --project is given');

  // --no-search skips ccc indexing
  const noSearchRoot = makeTempDir(t);
  const noSearchMock = makeDeps(noSearchRoot);
  await runSetup(['--root', noSearchRoot, '--no-search'], noSearchMock.deps);

  const cccCalls = noSearchMock.execCalls.filter((call) => call.cmd === 'ccc');
  assert.equal(cccCalls.length, 0, '--no-search should skip invoking ccc');
});

function extractFlagValue(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx !== -1) {
    return argv[idx + 1];
  }
  const inline = argv.find((arg) => arg.startsWith(`${flag}=`));
  return inline ? inline.slice(flag.length + 1) : undefined;
}

void test('runSetup --target gemini forwards --target gemini to runInit, writes swarm.provider to board.json, and scaffolds GEMINI.md', async (t) => {
  const root = makeTempDir(t);
  const { deps, initCalls } = makeDeps(root);
  const origInitBoard = deps.initBoard;
  deps.initBoard = (opts) => {
    const res = origInitBoard(opts);
    const boardPath = path.join(root, 'docs', 'agents', 'board.json');
    mkdirSync(path.dirname(boardPath), { recursive: true });
    writeFileSync(boardPath, `${JSON.stringify({ owner: opts.owner, number: 1, repo: opts.repo }, null, 2)}\n`, 'utf8');
    return res;
  };

  const result = await runSetup(['--target', 'gemini', '--root', root], deps);

  assert.equal(initCalls.length, 1, 'runInit should be invoked once');
  assert.equal(
    extractFlagValue(initCalls[0], '--target'),
    'gemini',
    `expected --target gemini to be forwarded to runInit, got: ${initCalls[0].join(' ')}`,
  );

  const geminiMdPath = path.join(root, 'GEMINI.md');
  assert.equal(existsSync(geminiMdPath), true, 'GEMINI.md should be scaffolded');
  assert.ok(readFileSync(geminiMdPath, 'utf8').trim().length > 0, 'GEMINI.md should be non-empty');

  const createdSet = new Set(result.created.map((p) => normalizeRelPath(p, root)));
  assert.equal(createdSet.has('GEMINI.md'), true, 'GEMINI.md should be listed in result.created');

  const board = JSON.parse(readFileSync(path.join(root, 'docs', 'agents', 'board.json'), 'utf8'));
  assert.equal(board.swarm?.provider, 'gemini', 'board.json should set swarm.provider to gemini');
  assert.equal(board.owner, 'acme', 'board.json should preserve owner');
  assert.equal(board.repo, 'acme/widget', 'board.json should preserve repo');
});

void test('runSetup --target gemini preserves existing board.json fields and preserves existing GEMINI.md on re-run', async (t) => {
  const root = makeTempDir(t);
  const boardPath = path.join(root, 'docs', 'agents', 'board.json');
  mkdirSync(path.dirname(boardPath), { recursive: true });
  writeFileSync(
    boardPath,
    `${JSON.stringify(
      {
        owner: 'acme',
        number: 7,
        repo: 'acme/widget',
        projectId: 'PVT_existing',
        swarm: {
          baseBranch: 'main',
          maxRounds: 3,
        },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );

  const geminiMdPath = path.join(root, 'GEMINI.md');
  const sentinel = 'CUSTOM GEMINI SENTINEL\n';
  writeFileSync(geminiMdPath, sentinel, 'utf8');

  const firstMock = makeDeps(root);
  const firstResult = await runSetup(['--target', 'gemini', '--root', root], firstMock.deps);

  const board = JSON.parse(readFileSync(boardPath, 'utf8'));
  assert.equal(board.swarm?.provider, 'gemini', 'board.json should have swarm.provider set to gemini');
  assert.equal(board.owner, 'acme', 'existing board.json owner must not be clobbered');
  assert.equal(board.number, 7, 'existing board.json number must not be clobbered');
  assert.equal(board.repo, 'acme/widget', 'existing board.json repo must not be clobbered');
  assert.equal(board.projectId, 'PVT_existing', 'existing board.json projectId must not be clobbered');
  assert.equal(board.swarm?.baseBranch, 'main', 'existing board.json swarm.baseBranch must not be clobbered');
  assert.equal(board.swarm?.maxRounds, 3, 'existing board.json swarm.maxRounds must not be clobbered');

  assert.equal(readFileSync(geminiMdPath, 'utf8'), sentinel, 'existing GEMINI.md must not be overwritten');
  const firstCreated = new Set(firstResult.created.map((p) => normalizeRelPath(p, root)));
  const firstSkipped = new Set(firstResult.skipped.map((p) => normalizeRelPath(p, root)));
  assert.equal(firstCreated.has('GEMINI.md'), false, 'existing GEMINI.md must not be in created');
  assert.equal(firstSkipped.has('GEMINI.md'), true, 'existing GEMINI.md must be in skipped');

  // Re-running setup should keep GEMINI.md intact
  const secondMock = makeDeps(root);
  const secondResult = await runSetup(['--target', 'gemini', '--root', root], secondMock.deps);
  assert.equal(readFileSync(geminiMdPath, 'utf8'), sentinel, 'GEMINI.md must remain intact on re-run');
  const secondCreated = new Set(secondResult.created.map((p) => normalizeRelPath(p, root)));
  const secondSkipped = new Set(secondResult.skipped.map((p) => normalizeRelPath(p, root)));
  assert.equal(secondCreated.has('GEMINI.md'), false, 'GEMINI.md must not be in created on re-run');
  assert.equal(secondSkipped.has('GEMINI.md'), true, 'GEMINI.md must be in skipped on re-run');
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
      assert.match(err.message, /gemini/iu);
      assert.match(err.message, /all/iu);
      return true;
    },
  );
});
