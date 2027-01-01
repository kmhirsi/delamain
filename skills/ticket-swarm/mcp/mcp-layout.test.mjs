import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FINDING_TOOLS, runFindings } from './finding-tools.mjs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const SKILL_DIR = path.resolve(import.meta.dirname, '..');
const MCP_DIR = import.meta.dirname;
const SELF = path.basename(import.meta.filename);
const MOVED = ['ask-mcp.mjs', 'ask-mcp.test.mjs', 'plan-mcp.mjs'];
const SERVERS = ['ask-mcp.mjs', 'plan-mcp.mjs', 'agent-mcp.mjs', 'home-mcp.mjs'];
const FILES = [...new Set([...MOVED, ...SERVERS])];

function skillSources(dir = SKILL_DIR, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) skillSources(full, out);
    else if (entry.name.endsWith('.mjs') && entry.name !== SELF) out.push(full);
  }
  return out;
}

test('moved files live under mcp/ and are gone from the skill root', () => {
  for (const name of MOVED) {
    assert.ok(existsSync(path.join(MCP_DIR, name)), `${name} missing from mcp/`);
    assert.ok(!existsSync(path.join(SKILL_DIR, name)), `${name} still at skill root`);
  }
});

test('every MCP server is a file of mcp/', () => {
  for (const name of SERVERS) {
    assert.ok(existsSync(path.join(MCP_DIR, name)), `${name} missing from mcp/`);
  }
});

test('relative imports inside the mcp/ files resolve from mcp/', () => {
  for (const name of FILES) {
    const source = readFileSync(path.join(MCP_DIR, name), 'utf8');
    const specs = [...source.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/gu)].map((m) => m[1]);
    for (const spec of specs) {
      assert.ok(existsSync(path.resolve(MCP_DIR, spec)), `${name}: unresolved import ${spec}`);
    }
  }
});

test('no caller keeps a stale root path to a moved server', () => {
  for (const file of skillSources()) {
    const source = readFileSync(file, 'utf8');
    const label = path.relative(SKILL_DIR, file);
    for (const m of source.matchAll(/(['"`])((?:\.{1,2}\/)+(?:ask|plan|agent)-mcp\.mjs)\1/gu)) {
      const target = path.resolve(path.dirname(file), m[2]);
      assert.ok(target.startsWith(MCP_DIR + path.sep), `${label}: ${m[2]} does not point into mcp/`);
      assert.ok(existsSync(target), `${label}: ${m[2]} does not exist`);
    }
    if (path.dirname(file) !== MCP_DIR) {
      assert.doesNotMatch(
        source,
        /(?<!'mcp', )'(?:ask|plan|agent)-mcp\.mjs'/u,
        `${label} joins a server path without mcp/`,
      );
    }
  }
});

test('callers spawn the servers from mcp/', () => {
  const callers = [
    'webui/orchestrators/webui-orch.mjs',
    'webui/plan/webui-plan-turn.mjs',
    'webui/plan/webui-plan.mjs',
    'webui/agents/webui-assist.mjs',
  ];
  for (const rel of callers) {
    const source = readFileSync(path.join(SKILL_DIR, rel), 'utf8');
    const referencesServer = SERVERS.some((name) => source.includes(name));
    if (!referencesServer) continue;
    assert.match(source, /['"/\\]mcp['"/\\]/u, `${rel} references a server without the mcp/ folder`);
  }
});

test('each MCP server keeps the realpathSync CLI entrypoint guard', () => {
  for (const name of SERVERS) {
    const source = readFileSync(path.join(MCP_DIR, name), 'utf8');
    assert.match(source, /realpathSync/u, `${name} lost its realpathSync entrypoint guard`);
  }
});

test('the home server answers show and propose, each by its own check', async () => {
  const { answerLine, checkPropose } = await import('./home-mcp.mjs');
  const call = (name, args) =>
    answerLine(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }));
  const names = answerLine(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).result.tools.map(
    (t) => t.name,
  );
  assert.deepEqual(names, [
    'show',
    'propose',
    'look',
    'go',
    'do',
    'plan_feature',
    'report_audit',
    'report_attack',
    'report_design_notes',
    'offer_run_app',
    ...FINDING_TOOLS,
  ]);
  assert.equal(call('show', { view: 'codebase', why: 'The map.' }).result.isError, false);
  assert.equal(call('propose', { view: 'codebase', why: 'x' }).result.isError, true);
  const root = mkdtempSync(path.join(tmpdir(), 'home-mcp-'));
  mkdirSync(path.join(root, 'docs'));
  writeFileSync(path.join(root, 'docs', 'MAP.md'), '# Map\n\n## Notes\n');
  const draft = (files) => checkPropose({ view: 'codebase', title: 'Rename the part', files }, root);
  const made = draft([{ path: 'docs/MAP.md', edits: [{ old: '## Notes', new: '## Notebook' }] }]);
  assert.equal(made.isError, false);
  assert.match(made.text, /Nothing is written until they accept it/u);
  assert.equal(readFileSync(path.join(root, 'docs', 'MAP.md'), 'utf8'), '# Map\n\n## Notes\n');
  const missed = draft([{ path: 'docs/MAP.md', edits: [{ old: '## Gone', new: '## Here' }] }]);
  assert.equal(missed.isError, true);
  assert.match(missed.text, /not in the file/u);
  assert.equal(draft([{ path: 'src/a.mjs', text: 'x' }]).isError, true);
});

test('a finding tool runs the command it was started with, and says how to go on with none', () => {
  const calls = [];
  const spawn = (bin, args, options) => {
    calls.push({ args, input: options.input });
    return { status: 0, stdout: 'done\n' };
  };
  const argv = ['/repo', '/findings.mjs'];
  const findings = [{ id: 'rule:A->B', reason: 'It is a table.', only: ['a.mjs'] }];
  assert.deepEqual(runFindings('accept_findings', { findings }, { argv, spawn }), { isError: false, text: 'done' });
  runFindings('reopen_findings', { ids: ['--root=/x'], only: ['a.mjs'] }, { argv, spawn });
  assert.deepEqual(calls[0], {
    args: ['/findings.mjs', '--root=/repo', 'accept', '--stdin'],
    input: JSON.stringify(findings),
  });
  assert.deepEqual(calls[1].args, ['/findings.mjs', '--root=/repo', 'reopen', '--only=a.mjs', '--', '--root=/x']);
  assert.match(runFindings('findings', {}, { argv: [], spawn }).text, /npx @kmhirsi\/delamain findings/u);
});
