// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadConfig } from '../../update-gh-board/board.mjs';
import { SwarmBase } from '../runner/base.mjs';
import { getProvider } from './index.mjs';
import { OWN_CHOICES, registerStandInProvider } from '../fixtures/stand-in-provider.mjs';

registerStandInProvider(OWN_CHOICES);

function tempRepo(t, board) {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-overrides-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(board));
  return root;
}

function clearClaudeBinEnv(t) {
  const prev = process.env.CLAUDE_BIN;
  delete process.env.CLAUDE_BIN;
  t.after(() => {
    if (prev === undefined) {
      delete process.env.CLAUDE_BIN;
    } else {
      process.env.CLAUDE_BIN = prev;
    }
  });
}

/** Build a config through board.json, as the runner does, with binaries pointed at node. */
function cfgOf(t, swarm = {}) {
  clearClaudeBinEnv(t);
  const root = tempRepo(t, {
    repo: 'o/r',
    swarm: { claudeBin: process.execPath, standinBin: process.execPath, ...swarm },
  });
  return loadConfig(root);
}

/** Plain config object for adapter-level calls (no board.json needed). */
const plain = (swarm) => ({ swarm });

const claude = () => getProvider({ swarm: { provider: 'claude' } });
const standin = () => getProvider({ swarm: { provider: 'standin' } });

void test('flat swarm.modelMap applies to the default Provider when provider is omitted', () => {
  const cfg = plain({ modelMap: { sonnet: 'flat-sonnet' } });
  assert.equal(getProvider(cfg).id, 'claude');
  assert.equal(getProvider(cfg).mapModel('sonnet', cfg), 'flat-sonnet');
  assert.equal(getProvider(cfg).mapModel('haiku', cfg), 'haiku');
});

void test('swarm.providers.<id>.modelMap sets the tier model for that Provider only', () => {
  const cfg = plain({ providers: { standin: { modelMap: { sonnet: 'g-pro' } } } });
  assert.equal(standin().mapModel('sonnet', cfg), 'g-pro');
  assert.notEqual(claude().mapModel('sonnet', cfg), 'g-pro');
  assert.equal(claude().mapModel('sonnet', cfg), 'sonnet');
});

void test('swarm.providers.claude.modelMap sets the Claude tier model for the default Provider', () => {
  const cfg = plain({ providers: { claude: { modelMap: { opus: 'claude-opus-x' } } } });
  assert.equal(getProvider(cfg).mapModel('opus', cfg), 'claude-opus-x');
  assert.equal(getProvider(cfg).mapModel('sonnet', cfg), 'sonnet');
});

void test('for the default Provider, a per-Provider modelMap key wins over the flat key', () => {
  const cfg = plain({
    modelMap: { sonnet: 'flat-sonnet' },
    providers: { claude: { modelMap: { sonnet: 'per-sonnet' } } },
  });
  assert.equal(getProvider(cfg).mapModel('sonnet', cfg), 'per-sonnet');

  const standinDefault = plain({
    provider: 'standin',
    modelMap: { sonnet: 'flat-g' },
    providers: { standin: { modelMap: { sonnet: 'per-g' } } },
  });
  assert.equal(getProvider(standinDefault).mapModel('sonnet', standinDefault), 'per-g');
});

void test('flat swarm.modelMap is ignored by a non-default Provider', () => {
  // Default Provider is claude (provider omitted); the stand-in adapter must not receive the Claude-keyed flat ID.
  const cfg = plain({ modelMap: { sonnet: 'flat-x' } });
  assert.notEqual(standin().mapModel('sonnet', cfg), 'flat-x');
});

void test('flat swarm.modelMap applies to the stand-in when the stand-in is the default Provider', () => {
  const cfg = plain({ provider: 'standin', modelMap: { sonnet: 'flat-g' } });
  assert.equal(getProvider(cfg).mapModel('sonnet', cfg), 'flat-g');
});

void test('a per-Provider modelMap for one Provider is never passed to the other', () => {
  const cfg = plain({ providers: { claude: { modelMap: { sonnet: 'claude-only-id' } } } });
  assert.notEqual(standin().mapModel('sonnet', cfg), 'claude-only-id');
});

void test('swarm.providers.standin.coAuthor sets the stand-in trailer name for that tier only', () => {
  const cfg = plain({ providers: { standin: { coAuthor: { sonnet: 'Team Sonnet' } } } });
  const trailer = standin().coAuthor('sonnet', cfg);
  assert.match(trailer, /^Co-Authored-By: /u);
  assert.match(trailer, /Team Sonnet/u);
});

void test('flat swarm.coAuthor is ignored by a non-default Provider', () => {
  const cfg = plain({ coAuthor: { sonnet: 'Flat Name' } });
  assert.doesNotMatch(standin().coAuthor('sonnet', cfg), /Flat Name/u);
});

void test('flat swarm.coAuthor applies to the stand-in when the stand-in is the default Provider', () => {
  const cfg = plain({ provider: 'standin', coAuthor: { sonnet: 'Flat Name' } });
  assert.match(standin().coAuthor('sonnet', cfg), /Flat Name/u);
});

void test('for the default stand-in Provider, a per-Provider coAuthor key wins over the flat key', () => {
  const cfg = plain({
    provider: 'standin',
    coAuthor: { sonnet: 'Flat Name' },
    providers: { standin: { coAuthor: { sonnet: 'Per Name' } } },
  });
  const trailer = standin().coAuthor('sonnet', cfg);
  assert.match(trailer, /Per Name/u);
  assert.doesNotMatch(trailer, /Flat Name/u);
});

void test('SwarmBase#coAuthor honours the flat swarm.coAuthor for the default Claude Provider', (t) => {
  const cfg = cfgOf(t, { coAuthor: { sonnet: 'Flat Sonnet' } });
  const base = new SwarmBase(cfg, 'overrides-flat', 'main');
  assert.equal(base.coAuthor('sonnet'), 'Co-Authored-By: Flat Sonnet <noreply@anthropic.com>');
});

void test('SwarmBase#coAuthor: per-Provider claude coAuthor wins over flat for the default Claude Provider', (t) => {
  const cfg = cfgOf(t, {
    coAuthor: { sonnet: 'Flat Sonnet' },
    providers: { claude: { coAuthor: { sonnet: 'Per Sonnet' } } },
  });
  const base = new SwarmBase(cfg, 'overrides-per', 'main');
  assert.equal(base.coAuthor('sonnet'), 'Co-Authored-By: Per Sonnet <noreply@anthropic.com>');
});

void test('SwarmBase#coAuthor never uses another Provider per-Provider coAuthor', (t) => {
  const cfg = cfgOf(t, {
    providers: { standin: { coAuthor: { sonnet: 'Stand-in Only' } } },
  });
  const base = new SwarmBase(cfg, 'overrides-other', 'main');
  assert.equal(base.coAuthor('sonnet'), 'Co-Authored-By: Claude Sonnet <noreply@anthropic.com>');
});

void test('SwarmBase#coAuthor uses the stand-in per-Provider coAuthor when the stand-in is the default', (t) => {
  const cfg = cfgOf(t, {
    provider: 'standin',
    coAuthor: { sonnet: 'Flat Name' },
    providers: { standin: { coAuthor: { sonnet: 'Per Name' } }, claude: { coAuthor: { sonnet: 'Claude Only' } } },
  });
  const base = new SwarmBase(cfg, 'overrides-standin-base', 'main');
  const trailer = base.coAuthor('sonnet');
  assert.match(trailer, /Per Name/u);
  assert.doesNotMatch(trailer, /Claude Only|Flat Name/u);
});

void test('with no overrides, Claude and the stand-in keep their previous trailers and model IDs', (t) => {
  const cfg = cfgOf(t, {});
  const base = new SwarmBase(cfg, 'overrides-none', 'main');
  assert.equal(base.coAuthor('sonnet'), 'Co-Authored-By: Claude Sonnet <noreply@anthropic.com>');
  assert.equal(claude().mapModel('haiku', cfg), 'haiku');

  const bare = plain({});
  const standinTrailer = standin().coAuthor('sonnet', bare);
  assert.equal(
    standinTrailer,
    `Co-Authored-By: Stand-in (${standin().mapModel('sonnet', bare)}) <noreply@example.com>`,
  );
});

void test('the update-gh-board skill documents the per-Provider swarm keys', () => {
  const skill = readFileSync(new URL('../../update-gh-board/SKILL.md', import.meta.url), 'utf8');
  const keysLine = skill.split('\n').find((line) => line.includes('keys:'));
  assert.ok(keysLine, 'SKILL.md should list swarm keys');
  assert.match(keysLine, /providers/u);
  assert.match(keysLine, /modelMap/u);
});
