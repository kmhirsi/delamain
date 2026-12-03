// Tests for the report-result stdio MCP server and its JSON Schema validator.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { MERGE_SCHEMA, OPTIMIZER_SCHEMA, REVIEW_SCHEMA, WORK_SCHEMA } from '../runner/schemas.mjs';
import { RESULT_TOOL, SERVER, TOOL, handleReport, validateSchema } from './report-result-mcp.mjs';

const SERVER_SCRIPT = path.join(import.meta.dirname, 'report-result-mcp.mjs');

const VALID_WORK = {
  commit: 'abc1234',
  summary: 'implemented report-result MCP server',
  unmet: [],
  blocker: '',
  permission: '',
};

const VALID_REVIEW_PASS = {
  verdict: 'PASS',
  commands: ['node --test skills/ticket-swarm/report-result-mcp.test.mjs: pass'],
  findings: [],
  permission: '',
};

const VALID_REVIEW_FAIL = {
  verdict: 'FAIL',
  commands: ['node --test skills/ticket-swarm/report-result-mcp.test.mjs: fail'],
  findings: [
    {
      role: 'coder',
      file: 'skills/ticket-swarm/report-result-mcp.mjs',
      line: 42,
      problem: 'Missing integer check for schema validation.',
      acceptance: 'validateSchema rejects non-integer numbers for integer fields',
      size: 'small',
    },
  ],
  unfinished: false,
  permission: '',
};

const VALID_MERGE = {
  resolved: true,
  summary: 'resolved conflict in schemas.mjs',
  permission: '',
};

const VALID_OPTIMIZER = {
  action: 'split',
  reason: 'Ticket spans two independent modules.',
  model: '',
  children: [
    {
      id: 'sub-1',
      title: 'Add validator',
      what: 'Validate payloads against JSON Schema',
      acceptance: ['validateSchema returns field-level errors'],
      covers: ['validateSchema returns field-level errors'],
      testSeam: 'validateSchema(value, schema, path?)',
      files: ['skills/ticket-swarm/report-result-mcp.mjs'],
      model: 'sonnet',
      blockedBy: [],
    },
  ],
  permission: '',
};

function makeTempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'report-result-mcp-'));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return dir;
}

void test('exports expected MCP server and tool constants', () => {
  assert.equal(SERVER, 'swarm-result');
  assert.equal(TOOL, 'report_result');
  assert.equal(RESULT_TOOL, 'mcp__swarm-result__report_result');
});

void test('validateSchema accepts valid payloads for all Delamain stage schemas', () => {
  assert.deepEqual(validateSchema(VALID_WORK, WORK_SCHEMA), []);
  assert.deepEqual(validateSchema(VALID_REVIEW_PASS, REVIEW_SCHEMA), []);
  assert.deepEqual(validateSchema(VALID_REVIEW_FAIL, REVIEW_SCHEMA), []);
  assert.deepEqual(validateSchema(VALID_MERGE, MERGE_SCHEMA), []);
  assert.deepEqual(validateSchema(VALID_OPTIMIZER, OPTIMIZER_SCHEMA), []);
});

void test('validateSchema reports missing required fields', () => {
  const errors = validateSchema({ summary: 'done', blocker: '', permission: '' }, WORK_SCHEMA);
  assert.ok(errors.length >= 2);
  assert.ok(errors.every((e) => typeof e === 'string' && e.length > 0));
  assert.match(errors.join('\n'), /commit/u);
  assert.match(errors.join('\n'), /unmet/u);
});

void test('validateSchema reports wrong types including object, array, string, boolean, and integer', () => {
  const nullErrors = validateSchema(null, WORK_SCHEMA);
  assert.ok(nullErrors.length > 0);

  const arrayRootErrors = validateSchema([], WORK_SCHEMA);
  assert.ok(arrayRootErrors.length > 0);

  const workErrors = validateSchema(
    { commit: 123, summary: true, unmet: 'none', blocker: '', permission: '' },
    WORK_SCHEMA,
  );
  assert.ok(workErrors.length >= 3);
  assert.match(workErrors.join('\n'), /commit/u);
  assert.match(workErrors.join('\n'), /summary/u);
  assert.match(workErrors.join('\n'), /unmet/u);

  const mergeErrors = validateSchema({ resolved: 'yes', summary: 'ok', permission: '' }, MERGE_SCHEMA);
  assert.ok(mergeErrors.length > 0);
  assert.match(mergeErrors.join('\n'), /resolved/u);

  const floatLineErrors = validateSchema(
    {
      ...VALID_REVIEW_FAIL,
      findings: [{ ...VALID_REVIEW_FAIL.findings[0], line: 12.5 }],
    },
    REVIEW_SCHEMA,
  );
  assert.ok(floatLineErrors.length > 0);
  assert.match(floatLineErrors.join('\n'), /line/u);
});

void test('validateSchema reports invalid enum values at top-level and nested paths', () => {
  const topErrors = validateSchema({ ...VALID_REVIEW_PASS, verdict: 'MAYBE' }, REVIEW_SCHEMA);
  assert.ok(topErrors.length > 0);
  assert.match(topErrors.join('\n'), /verdict/u);

  const nestedErrors = validateSchema(
    {
      ...VALID_REVIEW_FAIL,
      findings: [{ ...VALID_REVIEW_FAIL.findings[0], role: 'manager', size: 'huge' }],
    },
    REVIEW_SCHEMA,
  );
  assert.ok(nestedErrors.length >= 2);
  assert.match(nestedErrors.join('\n'), /role/u);
  assert.match(nestedErrors.join('\n'), /size/u);
});

void test('validateSchema reports invalid nested object and array items', () => {
  const badArrayItem = validateSchema({ ...VALID_WORK, unmet: ['ok', 42] }, WORK_SCHEMA);
  assert.ok(badArrayItem.length > 0);
  assert.match(badArrayItem.join('\n'), /unmet/u);

  const missingNestedReq = validateSchema(
    {
      ...VALID_REVIEW_FAIL,
      findings: [{ role: 'coder', file: 'a.mjs', problem: 'bug' }],
    },
    REVIEW_SCHEMA,
  );
  assert.ok(missingNestedReq.length > 0);
  assert.match(missingNestedReq.join('\n'), /findings/u);
  assert.match(missingNestedReq.join('\n'), /size/u);

  const badChild = validateSchema(
    {
      ...VALID_OPTIMIZER,
      children: [{ ...VALID_OPTIMIZER.children[0], model: 'invalid-model', files: 'not-an-array' }],
    },
    OPTIMIZER_SCHEMA,
  );
  assert.ok(badChild.length >= 2);
  assert.match(badChild.join('\n'), /children/u);
});

void test('validateSchema enforces additionalProperties: false', () => {
  const strictSchema = {
    type: 'object',
    properties: {
      name: { type: 'string' },
      nested: {
        type: 'object',
        properties: { ok: { type: 'boolean' } },
        required: ['ok'],
        additionalProperties: false,
      },
    },
    required: ['name'],
    additionalProperties: false,
  };

  assert.deepEqual(validateSchema({ name: 'alpha', nested: { ok: true } }, strictSchema), []);

  const topExtra = validateSchema({ name: 'alpha', extra: 1 }, strictSchema);
  assert.ok(topExtra.length > 0);
  assert.match(topExtra.join('\n'), /extra/u);

  const nestedExtra = validateSchema({ name: 'alpha', nested: { ok: true, unexpected: 'x' } }, strictSchema);
  assert.ok(nestedExtra.length > 0);
  assert.match(nestedExtra.join('\n'), /unexpected/u);
});

void test('validateSchema includes custom path prefix when provided', () => {
  const errors = validateSchema(123, { type: 'string' }, 'payload.summary');
  assert.ok(errors.length > 0);
  assert.match(errors.join('\n'), /payload\.summary/u);
});

void test('handleReport returns ok and writes JSON to outFile when valid', (t) => {
  const dir = makeTempDir(t);
  const outFile = path.join(dir, 'result.json');

  const withoutFile = handleReport(VALID_WORK, WORK_SCHEMA);
  assert.deepEqual(withoutFile, { ok: true, value: VALID_WORK });

  const withFile = handleReport(VALID_WORK, WORK_SCHEMA, outFile);
  assert.deepEqual(withFile, { ok: true, value: VALID_WORK });
  assert.equal(existsSync(outFile), true);
  assert.deepEqual(JSON.parse(readFileSync(outFile, 'utf8')), VALID_WORK);
});

void test('handleReport returns errors and does not write outFile when invalid', (t) => {
  const dir = makeTempDir(t);
  const outFile = path.join(dir, 'result.json');

  const result = handleReport({ commit: 123 }, WORK_SCHEMA, outFile);
  assert.equal(result.ok, false);
  assert.ok(Array.isArray(result.errors) && result.errors.length > 0);
  assert.ok(result.errors.every((e) => typeof e === 'string' && e.length > 0));
  assert.equal(existsSync(outFile), false);

  const withoutFile = handleReport({ resolved: 'nope' }, MERGE_SCHEMA);
  assert.equal(withoutFile.ok, false);
  assert.ok(Array.isArray(withoutFile.errors) && withoutFile.errors.length > 0);
});

/** Spawn report-result-mcp.mjs with a schema file and output file, wired to a JSON-RPC client. */
function startServer(t, schema) {
  const dir = mkdtempSync(path.join(tmpdir(), 'report-result-mcp-'));
  const schemaFile = path.join(dir, 'schema.json');
  const outFile = path.join(dir, 'result.json');
  writeFileSync(schemaFile, JSON.stringify(schema));

  const child = spawn(process.execPath, [SERVER_SCRIPT, '--schema', schemaFile, '--out', outFile], {
    cwd: dir,
    env: {
      ...process.env,
      SWARM_RESULT_SCHEMA: schemaFile,
      SWARM_RESULT_OUT: outFile,
    },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const exited = new Promise((resolve) => {
    child.once('exit', resolve);
  });

  const waiting = new Map();
  const rl = createInterface({ input: child.stdout });
  rl.on('line', (line) => {
    const message = JSON.parse(line);
    waiting.get(message.id)?.(message);
  });

  t.after(async () => {
    try {
      rl.close();
      child.stdin.end();
      if (child.exitCode === null && child.signalCode === null) {
        child.kill();
      }
      await exited;
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  let count = 0;
  const call = async (method, params) => {
    const id = ++count;
    const answer = new Promise((resolve) => {
      waiting.set(id, resolve);
    });
    send({ id, method, params });
    return answer;
  };
  return { outFile, call, send };
}

void test('stdio MCP server validates and writes structured result end-to-end', { timeout: 30e3 }, async (t) => {
  const { outFile, call, send } = startServer(t, WORK_SCHEMA);

  const init = await call('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'test', version: '1' },
  });
  assert.ok(init.result.capabilities.tools);
  assert.equal(init.result.serverInfo.name, SERVER);
  send({ method: 'notifications/initialized' });

  const { result: listed } = await call('tools/list', {});
  assert.equal(listed.tools.length, 1);
  assert.equal(listed.tools[0].name, TOOL);
  assert.deepEqual(listed.tools[0].inputSchema, WORK_SCHEMA);

  const { result: invalid } = await call('tools/call', {
    name: TOOL,
    arguments: { commit: 42, summary: 'broken' },
  });
  assert.equal(invalid.isError, true);
  assert.ok(Array.isArray(invalid.content) && invalid.content.length > 0);
  assert.match(invalid.content[0].text, /commit/u);
  assert.equal(existsSync(outFile), false);

  const { result: valid } = await call('tools/call', {
    name: TOOL,
    arguments: VALID_WORK,
  });
  assert.notEqual(valid.isError, true);
  assert.equal(existsSync(outFile), true);
  assert.deepEqual(JSON.parse(readFileSync(outFile, 'utf8')), VALID_WORK);
});
