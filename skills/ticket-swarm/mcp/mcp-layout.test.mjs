// Layout tests for the stdio MCP servers moved into skills/ticket-swarm/mcp/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const SKILL_DIR = path.resolve(import.meta.dirname, '..');
const MCP_DIR = import.meta.dirname;
const SELF = path.basename(import.meta.filename);
const MOVED = ['ask-mcp.mjs', 'ask-mcp.test.mjs', 'plan-mcp.mjs'];
const SERVERS = ['ask-mcp.mjs', 'plan-mcp.mjs', 'agent-mcp.mjs', 'home-mcp.mjs'];
/** The files of mcp/ whose relative imports are checked: the moved ones and the servers made here. */
const FILES = [...new Set([...MOVED, ...SERVERS])];

/** All .mjs files under the skill directory, recursively, excluding this test file. */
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
    // Relative specifiers must resolve to the server inside mcp/ (or to a file that exists there).
    for (const m of source.matchAll(/(['"`])((?:\.{1,2}\/)+(?:ask|plan|agent)-mcp\.mjs)\1/gu)) {
      const target = path.resolve(path.dirname(file), m[2]);
      assert.ok(target.startsWith(MCP_DIR + path.sep), `${label}: ${m[2]} does not point into mcp/`);
      assert.ok(existsSync(target), `${label}: ${m[2]} does not exist`);
    }
    // Bare names used with path.join must be joined with the mcp folder, outside mcp/ itself.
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
