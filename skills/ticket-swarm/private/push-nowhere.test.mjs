import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getProvider, listProviders } from '../providers/index.mjs';
import { SwarmAgents } from '../runner/loop/agentrun.mjs';
import { pushNowhere } from './push-nowhere.mjs';

const top = mkdtempSync(path.join(tmpdir(), 'delamain-nowhere-'));
after(() => rmSync(top, { recursive: true, force: true }));

const AWAY = 'https://delamain.invalid/me/shop.git';
const run = (cwd, env, program, ...args) => spawnSync(program, args, { cwd, env, encoding: 'utf8' });

function shop(name, settings = []) {
  const dir = path.join(top, name);
  const bare = path.join(top, `${name}.git`).replaceAll('\\', '/');
  const git = (...args) => assert.equal(run(top, process.env, 'git', ...args).status, 0, args.join(' '));
  git('init', '-q', '--bare', bare);
  git('init', '-q', '-b', 'work', dir);
  git('-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-q', '--allow-empty', '-m', 'a');
  git('-C', dir, 'push', '-q', bare, 'HEAD:refs/heads/main');
  git('-C', dir, 'remote', 'add', 'origin', AWAY);
  for (const [key, value] of [[`url.${bare}.insteadOf`, AWAY], ...settings]) {
    git('-C', dir, 'config', key.replace('BARE', bare), value.replace('BARE', bare));
  }
  return {
    dir,
    bare,
    landed: () => /refs\/heads\/x/u.test(run(top, process.env, 'git', '-C', bare, 'show-ref').stdout),
  };
}

const REF = 'HEAD:refs/heads/x';
const NODE = `require('node:child_process').execFileSync('git',['pu'+'sh','origin','${REF}'])`;

const SHOPS = {
  plain: [],
  'own push address': [['remote.origin.pushurl', AWAY]],
  'a rewrite of the owner that is longer': [['url.BARE.pushInsteadOf', AWAY]],
};

for (const [name, settings] of Object.entries(SHOPS)) {
  test(`a push of a worker to a network address goes nowhere: ${name}`, () => {
    const { dir, landed } = shop(name.replaceAll(' ', '-'), settings);
    const env = pushNowhere(dir, process.env);
    for (const [program, ...args] of [
      ['git', 'push', 'origin', REF],
      ['git', 'push', '--all', 'origin'],
      [process.execPath, '-e', NODE],
    ]) {
      const { status, stderr } = run(dir, env, program, ...args);
      assert.notEqual(status, 0);
      assert.match(stderr, /delamain-refuses-push/u);
    }
    assert.equal(landed(), false);
    assert.equal(run(dir, env, 'git', 'fetch', 'origin').status, 0, 'a fetch works');
    assert.equal(run(dir, process.env, 'git', 'push', '-q', 'origin', REF).status, 0, 'without it the push goes out');
    assert.equal(landed(), true);
  });
}

test('a push by address goes nowhere, whatever the form of the address', () => {
  const { dir } = shop('address', [['remote.mine.url', 'gh:me/shop.git']]);
  const env = pushNowhere(dir, process.env);
  for (const to of [
    'https://x.invalid/a.git',
    'http://x.invalid/a',
    'ssh://x.invalid/a',
    'git://x.invalid/a',
    'git@x.invalid:a',
    'gh:me/other',
  ]) {
    assert.match(run(dir, env, 'git', 'push', to, REF).stderr, /delamain-refuses-push/u, to);
  }
});

test('a push to a folder still works', () => {
  const { dir, bare, landed } = shop('folder');
  assert.equal(run(dir, pushNowhere(dir, process.env), 'git', 'push', '-q', bare, REF).status, 0);
  assert.equal(landed(), true);
  const local = shop('local', [['remote.near.url', 'BARE']]);
  assert.equal(run(local.dir, pushNowhere(local.dir, process.env), 'git', 'push', '-q', 'near', REF).status, 0);
});

test('what the owner set in the environment of git stays', () => {
  const { dir } = shop('kept');
  const own = { ...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'Kim' };
  const env = pushNowhere(dir, own);
  assert.equal(run(dir, env, 'git', 'config', 'user.name').stdout.trim(), 'Kim');
  assert.match(run(dir, env, 'git', 'push', 'origin', REF).stderr, /delamain-refuses-push/u);
});

async function envOfWorker(cwd, provider) {
  let given = null;
  const swarm = Object.assign(Object.create(SwarmAgents.prototype), {
    root: cwd,
    dir: cwd,
    key: 'k',
    cfg: {},
    state: {},
    sw: { agentTimeoutMin: 1, allow: [] },
    agentTier: () => ({ model: 'sonnet', effort: 'low' }),
    providerFor: () => provider,
    binOf: () => 'agent',
    settingsOf: () => null,
    agentArgs: () => [],
    syncPrivate: () => {},
    readStaleUsage: async () => {},
    holdStart: async () => 0,
    newStreamFile: () => path.join(cwd, 'stream'),
    guardSnapshot: () => null,
    runCli: async (file, args, { env }) => {
      given = env;
      return { code: 0, out: '' };
    },
    reportChanges: () => {},
    reportEnded: () => {},
    logUsage: () => {},
    takeResult: () => ({ structured: true }),
    accept: () => 'ok',
  });
  await swarm.runAgent({ role: 'swarm-coder', n: 1, cwd, tier: {}, prompt: 'go' });
  return given;
}

for (const id of ['claude', 'antigravity']) {
  test(`a worker of ${id} starts with it`, async () => {
    assert.ok(listProviders().includes(id));
    const { dir, landed } = shop(`worker-${id}`);
    const env = await envOfWorker(dir, getProvider({}, id));
    assert.match(run(dir, env, 'git', 'push', 'origin', REF).stderr, /delamain-refuses-push/u);
    assert.equal(landed(), false);
  });
}
