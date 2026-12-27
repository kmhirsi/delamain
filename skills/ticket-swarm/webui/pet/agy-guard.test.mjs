import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { orchDeny } from '../../providers/antigravity.mjs';
import { eventOf, EVENTS_FILE, GUARD_ENV, judge, POLICY_FILE } from './agy-guard.mjs';

const dir = mkdtempSync(path.join(tmpdir(), 'agy-guard-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const root = path.join(dir, 'repo');
const policy = (mode) => ({ mode, root, own: path.join(root, '.claude', 'swarm', 'pet'), deny: orchDeny() });
const uses = (name, args, more = {}) => ({ hookEventName: 'PreToolUse', toolCall: { id: 'c1', name, args }, ...more });
const decide = (mode, name, args, more) => judge(uses(name, args, more), policy(mode)).decision;

describe('the guard of an Antigravity chat', () => {
  it('asks before an edit in Ask first, and lets it pass when edits are free', () => {
    const file = { TargetFile: path.join(root, 'a.md') };
    assert.equal(decide('default', 'write_file', file), 'force_ask');
    assert.equal(decide('acceptEdits', 'write_file', file), 'allow');
    assert.equal(decide('auto', 'edit_file', { Path: 'a.md' }), 'allow');
  });

  it('stops every edit and command in Plan only, and says why', () => {
    const refused = judge(uses('write_file', { Path: 'a.md' }), policy('plan'));
    assert.equal(refused.decision, 'deny');
    assert.match(refused.reason, /Plan only/u);
    assert.equal(decide('plan', 'run_command', { CommandLine: 'node --version' }), 'deny');
    assert.equal(decide('plan', 'read_file', { Path: 'a.md' }), 'allow');
  });

  it('lets the agent keep its own plan files, and never lets it touch the files of the chat', () => {
    const artifacts = path.join(dir, 'brain');
    const plan = { TargetFile: path.join(artifacts, 'plan.md') };
    assert.equal(decide('plan', 'write_file', plan, { artifactDirectoryPath: artifacts }), 'allow');
    const own = { TargetFile: path.join(root, '.claude', 'swarm', 'pet', 'agy', 'x', POLICY_FILE) };
    assert.equal(decide('auto', 'write_file', own), 'deny');
  });

  it('keeps what the rules of the repo keep for the owner, also when the chat acts alone', () => {
    assert.equal(decide('auto', 'run_command', { CommandLine: 'git push origin main' }), 'deny');
    assert.equal(decide('auto', 'run_command', { CommandLine: 'Git Push origin main' }), 'deny');
    assert.equal(decide('auto', 'run_command', { CommandLine: 'node --version' }), 'allow');
    assert.equal(decide('acceptEdits', 'run_command', { CommandLine: 'node --version' }), 'force_ask');
    assert.equal(decide('default', 'send_command_input', { Input: 'y' }), 'force_ask');
  });

  it('asks in Edits alone before a file that gives rights, and before one outside the repo, also through a link', () => {
    mkdirSync(path.join(root, 'src'), { recursive: true });
    mkdirSync(path.join(dir, 'other'), { recursive: true });
    symlinkSync(path.join(dir, 'other'), path.join(root, 'linked'), 'junction');
    const edit = (file) => decide('acceptEdits', 'write_file', { TargetFile: path.join(root, file) });
    assert.equal(edit('src/new.mjs'), 'allow');
    for (const file of [
      'docs/agents/board.json',
      '.git/hooks/pre-commit',
      '.claude/settings.json',
      '../x.md',
      'linked/x.md',
    ]) {
      assert.equal(edit(file), 'force_ask', file);
    }
  });

  it('keeps the threat model out of its hands in every mode: a change is a draft the owner confirms', () => {
    for (const mode of ['default', 'acceptEdits', 'auto']) {
      const file = path.join(root, 'docs', 'agents', 'Threat-Model.json');
      const { decision, reason } = judge(uses('write_file', { TargetFile: file }), policy(mode));
      assert.equal(decision, 'deny');
      assert.match(reason, /tool "propose"/u);
    }
  });

  it('writes down what a helper does with its arguments, and the root without them', () => {
    const base = { ...uses('read_file', { Path: 'a.md' }), stepIdx: 4, conversationId: 'h', rootConversationId: 'r' };
    assert.deepEqual(eventOf(base, 7), {
      at: 7,
      event: 'PreToolUse',
      chat: 'h',
      root: 'r',
      step: 4,
      id: 'c1',
      tool: 'read_file',
      args: { Path: 'a.md' },
    });
    assert.equal('args' in eventOf({ ...base, conversationId: 'r' }, 7), false);
  });

  it('runs as a hook: it reads the rules, answers and keeps the event, and refuses without rules', () => {
    const script = path.join(import.meta.dirname, 'agy-guard.mjs');
    const run = (input, folder) => {
      const env = { ...process.env, [GUARD_ENV]: folder };
      const { stdout } = spawnSync(process.execPath, [script], { input, env, encoding: 'utf8', windowsHide: true });
      return JSON.parse(stdout);
    };
    const input = JSON.stringify(uses('run_command', { CommandLine: 'git push' }, { conversationId: 'r' }));
    assert.equal(run(input, dir).decision, 'deny');
    writeFileSync(path.join(dir, POLICY_FILE), JSON.stringify(policy('auto')));
    assert.match(run(input, dir).reason, /rules of this repo/u);
    assert.equal(JSON.parse(readFileSync(path.join(dir, EVENTS_FILE), 'utf8')).tool, 'run_command');
    assert.deepEqual(run(JSON.stringify({ hookEventName: 'Stop', conversationId: 'r' }), dir), {});
    assert.equal(run('not json', dir).decision, 'deny');
  });
});
