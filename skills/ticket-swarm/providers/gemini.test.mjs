// Tests for the Gemini CLI provider adapter (`skills/ticket-swarm/providers/gemini.mjs`)
// and its registration in the provider registry (`skills/ticket-swarm/providers/index.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AGENT_ALLOW, AGENT_DENY } from './claude.mjs';
import { buildGeminiPolicyToml, findGemini, geminiProvider } from './gemini.mjs';
import { getProvider, listProviders } from './index.mjs';

/** Save and restore environment variables for the duration of a test. */
function withEnv(t, overrides) {
  const saved = new Map();
  for (const [key, val] of Object.entries(overrides)) {
    saved.set(key, process.env[key]);
    if (val === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = val;
    }
  }
  t.after(() => {
    for (const [key, val] of saved) {
      if (val === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = val;
      }
    }
  });
}

/** Create a temporary file to stand in for an executable binary. */
function tempBin(t, name = process.platform === 'win32' ? 'gemini.cmd' : 'gemini') {
  const dir = mkdtempSync(path.join(tmpdir(), 'swarm-gemini-bin-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const file = path.join(dir, name);
  writeFileSync(file, '');
  return { dir, file };
}

/** Extract the bare command prefix from a Claude-style `Bash(cmd:*)` or `Bash(cmd)` rule. */
function prefixOf(rule) {
  const m = /^Bash\((?<cmd>.*)\)$/u.exec(rule.trim());
  const inner = m ? m.groups.cmd : rule.trim();
  return inner.endsWith(':*') ? inner.slice(0, -2) : inner;
}

/** Parse a TOML scalar or flat array value, throwing on invalid syntax. */
function parseTomlValue(raw) {
  const s = raw.trim();
  if (s === 'true') {
    return true;
  }
  if (s === 'false') {
    return false;
  }
  if (/^[+-]?\d+(?:\.\d+)?$/u.test(s)) {
    return Number(s);
  }
  if (s.startsWith('"')) {
    return JSON.parse(s);
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1);
  }
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) {
      return [];
    }
    const items = [];
    let cur = '';
    let quote = null;
    let esc = false;
    for (const ch of inner) {
      if (esc) {
        cur += ch;
        esc = false;
      } else if (quote === '"' && ch === '\\') {
        cur += ch;
        esc = true;
      } else if (quote) {
        cur += ch;
        if (ch === quote) {
          quote = null;
        }
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        cur += ch;
      } else if (ch === ',') {
        if (cur.trim()) {
          items.push(parseTomlValue(cur));
        }
        cur = '';
      } else {
        cur += ch;
      }
    }
    assert.equal(quote, null, `Unterminated quote in TOML array: ${raw}`);
    if (cur.trim()) {
      items.push(parseTomlValue(cur));
    }
    return items;
  }
  throw new Error(`Invalid TOML value: ${raw}`);
}

/** Strip an inline `# comment` outside quotes. */
function stripComment(line) {
  let quote = null;
  let esc = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (esc) {
      esc = false;
    } else if (quote === '"' && ch === '\\') {
      esc = true;
    } else if (quote) {
      if (ch === quote) {
        quote = null;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

/** Minimal strict TOML parser for Gemini CLI policy files (`[[rule]]` tables + key/value pairs). */
function parsePolicyToml(text) {
  assert.equal(typeof text, 'string', 'TOML output must be a string');
  assert.ok(text.trim().length > 0, 'TOML output must not be empty');
  const root = {};
  let current = root;
  const lines = text.split(/\r?\n/u);

  for (let i = 0; i < lines.length; i++) {
    const cleaned = stripComment(lines[i]).trim();
    if (!cleaned) {
      continue;
    }
    const arrMatch = /^\[\[(?<name>[A-Za-z0-9_.-]+)\]\]$/u.exec(cleaned);
    if (arrMatch) {
      const { name } = arrMatch.groups;
      root[name] ||= [];
      assert.ok(Array.isArray(root[name]), `TOML key "${name}" cannot be both table and array`);
      current = {};
      root[name].push(current);
      continue;
    }
    const tblMatch = /^\[(?<name>[A-Za-z0-9_.-]+)\]$/u.exec(cleaned);
    if (tblMatch) {
      const { name } = tblMatch.groups;
      root[name] ||= {};
      current = root[name];
      continue;
    }
    const eq = cleaned.indexOf('=');
    assert.ok(eq > 0, `Invalid TOML line ${i + 1}: ${lines[i]}`);
    const key = cleaned.slice(0, eq).trim();
    let valStr = cleaned.slice(eq + 1).trim();
    // Support multiline TOML arrays.
    while (valStr.startsWith('[') && !valStr.endsWith(']') && i + 1 < lines.length) {
      i++;
      valStr += ` ${stripComment(lines[i]).trim()}`;
    }
    assert.match(key, /^[A-Za-z0-9_-]+$/u, `Invalid TOML key "${key}" on line ${i + 1}`);
    current[key] = parseTomlValue(valStr);
  }
  return root;
}

/** True when a parsed policy rule matches `prefix` (via `commandPrefix` or `argsPattern`). */
function ruleMatchesPrefix(rule, prefix) {
  const cp = rule.commandPrefix;
  if (typeof cp === 'string' && (cp === prefix || cp.startsWith(prefix))) {
    return true;
  }
  if (Array.isArray(cp) && cp.some((p) => typeof p === 'string' && (p === prefix || p.startsWith(prefix)))) {
    return true;
  }
  if (typeof rule.argsPattern === 'string' && rule.argsPattern.includes(prefix)) {
    return true;
  }
  return false;
}

/** Collect all tool names referenced by a policy rule as a lowercase array. */
function ruleToolNames(rule) {
  if (typeof rule.toolName === 'string') {
    return [rule.toolName.toLowerCase()];
  }
  if (Array.isArray(rule.toolName)) {
    return rule.toolName.map((n) => String(n).toLowerCase());
  }
  return [];
}

void test('registry exposes geminiProvider via getProvider and listProviders', () => {
  assert.ok(listProviders().includes('gemini'), 'listProviders() must include "gemini"');
  const resolved = getProvider({ swarm: { provider: 'gemini' } });
  assert.equal(resolved, geminiProvider);
  assert.equal(geminiProvider.id, 'gemini');
  assert.equal(typeof geminiProvider.displayName, 'string');
  assert.ok(geminiProvider.displayName.length > 0);
  for (const method of [
    'findBin',
    'workerArgs',
    'parseStream',
    'readStream',
    'readTranscript',
    'costOf',
    'mapModel',
    'isRateLimited',
  ]) {
    assert.equal(typeof geminiProvider[method], 'function', `geminiProvider.${method} should be a function`);
  }
});

void test('geminiProvider.capabilities declares non-interactive, reactive capabilities', () => {
  assert.deepEqual(geminiProvider.capabilities, {
    proactiveUsage: false,
    interactivePermissions: false,
    nativeJsonSchema: false,
  });
});

void test('findGemini resolves GEMINI_BIN, cfg.swarm.geminiBin, and throws clearly when missing', (t) => {
  const binA = tempBin(t);
  const binB = tempBin(t);
  const emptyDir = mkdtempSync(path.join(tmpdir(), 'swarm-gemini-empty-'));
  t.after(() => rmSync(emptyDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  withEnv(t, { GEMINI_BIN: binA.file });
  assert.equal(findGemini({}), binA.file, 'GEMINI_BIN should resolve when set');
  assert.equal(
    findGemini({ swarm: { geminiBin: binB.file } }),
    binA.file,
    'GEMINI_BIN should take precedence over cfg.swarm.geminiBin',
  );

  process.env.GEMINI_BIN = '';
  Reflect.deleteProperty(process.env, 'GEMINI_BIN');
  assert.equal(
    findGemini({ swarm: { geminiBin: binB.file } }),
    binB.file,
    'cfg.swarm.geminiBin should resolve when GEMINI_BIN is unset',
  );

  withEnv(t, {
    GEMINI_BIN: undefined,
    PATH: emptyDir,
    Path: emptyDir,
    HOME: emptyDir,
    USERPROFILE: emptyDir,
  });
  assert.throws(
    () => findGemini({ swarm: { geminiBin: path.join(emptyDir, 'missing-gemini') } }),
    (err) => err instanceof Error && /gemini/iu.test(err.message),
    'findGemini should throw a clear error naming gemini when no binary is found',
  );
});

void test('buildGeminiPolicyToml generates valid TOML with deny, allow, custom allow, and readOnly rules', () => {
  const customAllow = ['Bash(npm test:*)', 'Bash(npx vitest:*)'];
  const toml = buildGeminiPolicyToml({
    allow: [...AGENT_ALLOW, ...customAllow],
    deny: AGENT_DENY,
  });

  const parsed = parsePolicyToml(toml);
  const rules = parsed.rule ?? [];
  assert.ok(Array.isArray(rules) && rules.length > 0, 'TOML must define [[rule]] entries');

  const denyRules = rules.filter((r) => r.decision === 'deny');
  const allowRules = rules.filter((r) => r.decision === 'allow');

  for (const raw of AGENT_DENY) {
    const prefix = prefixOf(raw);
    assert.ok(
      denyRules.some((r) => ruleMatchesPrefix(r, prefix)),
      `Missing deny rule for AGENT_DENY prefix "${prefix}"`,
    );
  }

  for (const raw of [...AGENT_ALLOW, ...customAllow]) {
    const prefix = prefixOf(raw);
    assert.ok(
      allowRules.some((r) => ruleMatchesPrefix(r, prefix)),
      `Missing allow rule for prefix "${prefix}"`,
    );
  }

  const roToml = buildGeminiPolicyToml({
    allow: [...AGENT_ALLOW, ...customAllow],
    deny: AGENT_DENY,
    readOnly: true,
  });
  const roParsed = parsePolicyToml(roToml);
  const roDenyRules = (roParsed.rule ?? []).filter((r) => r.decision === 'deny');
  assert.ok(roDenyRules.length > denyRules.length, 'readOnly: true should add deny rules');
  assert.ok(
    roDenyRules.some((r) => ruleToolNames(r).some((name) => /write|replace|edit/u.test(name))),
    'readOnly: true should deny write/edit tools',
  );
});

void test('geminiProvider.mapModel maps haiku, sonnet, opus and respects cfg.swarm.modelMap overrides', () => {
  assert.equal(geminiProvider.mapModel('haiku'), 'gemini-2.5-flash-lite');
  assert.equal(geminiProvider.mapModel('sonnet'), 'gemini-2.5-flash');
  assert.equal(geminiProvider.mapModel('opus'), 'gemini-2.5-pro');

  const cfg = {
    swarm: {
      provider: 'gemini',
      modelMap: {
        sonnet: 'gemini-2.5-pro',
        opus: 'gemini-3-pro-preview',
      },
    },
  };
  assert.equal(geminiProvider.mapModel('sonnet', cfg), 'gemini-2.5-pro');
  assert.equal(geminiProvider.mapModel('opus', cfg), 'gemini-3-pro-preview');
  assert.equal(geminiProvider.mapModel('haiku', cfg), 'gemini-2.5-flash-lite');
  assert.equal(geminiProvider.mapModel('gemini-2.5-flash', cfg), 'gemini-2.5-flash');
});

void test('geminiProvider.isRateLimited detects 429, RESOURCE_EXHAUSTED, and quota errors only', () => {
  const limited = [
    'Error: HTTP 429 Too Many Requests',
    'Request failed with status 429',
    'RESOURCE_EXHAUSTED: Quota exceeded for quota metric',
    'API error: quota exhausted for model gemini-2.5-pro',
    'You have exceeded your quota for today',
  ];
  for (const sample of limited) {
    assert.equal(geminiProvider.isRateLimited(sample), true, `Expected rate-limited for: ${sample}`);
  }

  const normal = ['All tests passed with 0 errors.', '', null, undefined, 'Processed 42 items in 9ms'];
  for (const sample of normal) {
    assert.equal(geminiProvider.isRateLimited(sample), false, `Expected not rate-limited for: ${String(sample)}`);
  }
});

function checkFlag(args, flag, expected) {
  const idx = args.indexOf(flag);
  assert.ok(idx >= 0, `Expected ${flag} in workerArgs: ${JSON.stringify(args)}`);
  assert.equal(args[idx + 1], expected, `Expected ${flag} ${expected}`);
}

void test('geminiProvider.workerArgs produces --output-format stream-json and --model <mapped>', () => {
  const sonnetArgs = geminiProvider.workerArgs({ model: 'sonnet', cfg: {} });
  assert.ok(Array.isArray(sonnetArgs) && sonnetArgs.every((a) => typeof a === 'string'));
  checkFlag(sonnetArgs, '--output-format', 'stream-json');
  checkFlag(sonnetArgs, '--model', 'gemini-2.5-flash');

  const opusArgs = geminiProvider.workerArgs({ model: 'opus', cfg: {} });
  checkFlag(opusArgs, '--output-format', 'stream-json');
  checkFlag(opusArgs, '--model', 'gemini-2.5-pro');

  const mappedArgs = geminiProvider.workerArgs({
    model: 'haiku',
    cfg: { swarm: { provider: 'gemini', modelMap: { haiku: 'gemini-custom-lite' } } },
  });
  checkFlag(mappedArgs, '--output-format', 'stream-json');
  checkFlag(mappedArgs, '--model', 'gemini-custom-lite');
});
