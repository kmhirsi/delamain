#!/usr/bin/env node
// A zero-dependency stdio MCP server that enforces Delamain's stage JSON schemas for providers without
// Claude Code's native `--json-schema` flag.
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

export const SERVER = 'swarm-result';
export const TOOL = 'report_result';
export const RESULT_TOOL = `mcp__${SERVER}__${TOOL}`;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function describeType(value) {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return String(value);
  }
  return typeof value;
}

function matchesType(value, expected) {
  switch (expected) {
    case 'null':
      return value === null;
    case 'array':
      return Array.isArray(value);
    case 'object':
      return isPlainObject(value);
    case 'string':
      return typeof value === 'string';
    case 'boolean':
      return typeof value === 'boolean';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    default:
      return false;
  }
}

function deepEqual(a, b) {
  if (a === b) {
    return true;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) {
      return false;
    }
    return keysA.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]));
  }
  return false;
}

function propPath(basePath, key) {
  return basePath ? `${basePath}.${key}` : key;
}

function itemPath(basePath, index) {
  return basePath ? `${basePath}[${index}]` : `[${index}]`;
}

/**
 * Validate `value` against a JSON Schema subset (`type`, `required`, `properties`, `enum`, `items`,
 * `additionalProperties`, nested objects/arrays).
 * @param {unknown} value
 * @param {object | boolean} schema
 * @param {string} [fieldPath='$']
 * @returns {string[]} Empty array when valid, or human-readable violation messages.
 */
export function validateSchema(value, schema, fieldPath = '$') {
  const label = fieldPath || '$';
  if (schema === true || schema === null || schema === undefined) {
    return [];
  }
  if (schema === false) {
    return [`${label}: value is not allowed`];
  }
  if (typeof schema !== 'object') {
    return [];
  }

  const errors = [];

  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.some((expected) => matchesType(value, expected))) {
      errors.push(`${label}: expected ${allowed.join(' | ')}, got ${describeType(value)}`);
      return errors;
    }
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((entry) => deepEqual(value, entry))) {
    const choices = schema.enum.map((entry) => JSON.stringify(entry)).join(', ');
    errors.push(`${label}: must be one of ${choices}`);
  }

  if (isPlainObject(value)) {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!Object.hasOwn(value, key) || value[key] === undefined) {
          errors.push(`${propPath(fieldPath, key)}: missing required property`);
        }
      }
    }

    const props = isPlainObject(schema.properties) ? schema.properties : null;
    if (props) {
      for (const [key, propSchema] of Object.entries(props)) {
        if (Object.hasOwn(value, key) && value[key] !== undefined) {
          errors.push(...validateSchema(value[key], propSchema, propPath(fieldPath, key)));
        }
      }
    }

    if (schema.additionalProperties !== undefined && schema.additionalProperties !== true) {
      for (const key of Object.keys(value)) {
        if (value[key] === undefined || (props && Object.hasOwn(props, key))) {
          continue;
        }
        if (schema.additionalProperties === false) {
          errors.push(`${propPath(fieldPath, key)}: additional property is not allowed`);
        } else if (isPlainObject(schema.additionalProperties)) {
          errors.push(...validateSchema(value[key], schema.additionalProperties, propPath(fieldPath, key)));
        }
      }
    }
  }

  if (Array.isArray(value) && schema.items !== undefined) {
    if (Array.isArray(schema.items)) {
      const limit = Math.min(value.length, schema.items.length);
      for (let i = 0; i < limit; i += 1) {
        errors.push(...validateSchema(value[i], schema.items[i], itemPath(fieldPath, i)));
      }
    } else {
      for (let i = 0; i < value.length; i += 1) {
        errors.push(...validateSchema(value[i], schema.items, itemPath(fieldPath, i)));
      }
    }
  }

  return errors;
}

/**
 * Validate `args` against `schema` and, when valid and `outFile` is given, persist the JSON payload to disk.
 * @param {unknown} args
 * @param {object} schema
 * @param {string | null} [outFile]
 * @returns {{ ok: true, value: unknown } | { ok: false, errors: string[] }}
 */
export function handleReport(args, schema, outFile) {
  const errors = validateSchema(args, schema);
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  if (outFile) {
    try {
      mkdirSync(path.dirname(outFile), { recursive: true });
      writeFileSync(outFile, `${JSON.stringify(args, null, 2)}\n`, 'utf8');
    } catch (error) {
      return { ok: false, errors: [`Failed to write output file: ${error.message}`] };
    }
  }
  return { ok: true, value: args };
}

function parseArgs(argv) {
  let schemaSpec = null;
  let outFile = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--schema' && i + 1 < argv.length) {
      schemaSpec = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--schema=')) {
      schemaSpec = arg.slice('--schema='.length);
    } else if (arg === '--out' && i + 1 < argv.length) {
      outFile = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--out=')) {
      outFile = arg.slice('--out='.length);
    }
  }
  return { schemaSpec, outFile };
}

function parseSchemaSpec(spec) {
  const trimmed = spec.trim();
  const raw = trimmed.startsWith('{') ? trimmed : readFileSync(trimmed, 'utf8');
  const parsed = JSON.parse(raw);
  if (!isPlainObject(parsed)) {
    throw new Error('Schema must be a JSON object.');
  }
  return parsed;
}

function loadConfig(argv = process.argv.slice(2), env = process.env) {
  const cli = parseArgs(argv);
  const outFile = cli.outFile ?? env.SWARM_RESULT_OUT ?? null;
  if (cli.schemaSpec) {
    return { schema: parseSchemaSpec(cli.schemaSpec), outFile };
  }
  if (env.SWARM_RESULT_SCHEMA) {
    return { schema: parseSchemaSpec(env.SWARM_RESULT_SCHEMA), outFile };
  }
  if (env.SWARM_RESULT_SCHEMA_FILE) {
    const parsed = JSON.parse(readFileSync(env.SWARM_RESULT_SCHEMA_FILE, 'utf8'));
    if (!isPlainObject(parsed)) {
      throw new Error('Schema must be a JSON object.');
    }
    return { schema: parsed, outFile };
  }
  return { schema: { type: 'object' }, outFile };
}

function createMethods(schema, outFile) {
  const tools = [
    {
      name: TOOL,
      description: 'Report the structured stage result matching the required JSON schema.',
      inputSchema: schema,
    },
  ];
  return {
    initialize: ({ protocolVersion }) => ({
      protocolVersion: protocolVersion ?? '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: SERVER, version: '1.0.0' },
    }),
    ping: () => ({}),
    'tools/list': () => ({ tools }),
    'tools/call': ({ name, arguments: args = {} }) => {
      if (name && name !== TOOL) {
        return { content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true };
      }
      const result = handleReport(args, schema, outFile);
      if (!result.ok) {
        const details = result.errors.map((err) => `- ${err}`).join('\n');
        return {
          content: [
            {
              type: 'text',
              text: `Schema validation failed:\n${details}\nFix these errors and call ${TOOL} again.`,
            },
          ],
          isError: true,
        };
      }
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: true, result: result.value }) }],
        isError: false,
      };
    },
  };
}

/** The JSON-RPC answer to one line; null for a notification or a line that is not JSON. */
function answerLine(line, methods) {
  let message = null;
  try {
    message = JSON.parse(line);
  } catch {
    return null;
  }
  const { id, method, params = {} } = message ?? {};
  if (id === undefined || id === null) {
    return null;
  }
  if (!Object.hasOwn(methods, method)) {
    return { jsonrpc: '2.0', id, error: { code: -32_601, message: `No method ${method}` } };
  }
  return { jsonrpc: '2.0', id, result: methods[method](params) };
}

function serve() {
  const { schema, outFile } = loadConfig();
  const methods = createMethods(schema, outFile);
  const rl = createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    const reply = answerLine(line, methods);
    if (reply) {
      process.stdout.write(`${JSON.stringify(reply)}\n`);
    }
  });
  rl.on('close', () => process.exit(0));
}

function isMain() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return realpathSync(import.meta.filename) === realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isMain()) {
  serve();
}
