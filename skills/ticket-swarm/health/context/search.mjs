// The health checks of code search: the cocoindex MCP server, its index, and whether the agents use it.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { readLines } from '../../runner/interface-files.mjs';
import { searchCalls } from '../../agent-streams/stream/stream.mjs';
import { result, tryExec } from '../registry/shared.mjs';

const TIMEOUT_MS = 30e3;
const INDEX_DIR = '.cocoindex_code';
const USE_DAYS = 7;
/** Under this percent of agent runs with a code search, the use check warns. */
const USE_MIN = 20;

/**
 * The names of the cocoindex servers of the MCP config `file`; none for no file. An invalid file is the MCP config
 * check's to name.
 */
export function cocoindexServers(file) {
  try {
    const { mcpServers = {} } = JSON.parse(readFileSync(file, 'utf8'));
    return Object.entries(mcpServers)
      .filter(([name, s]) => /cocoindex/iu.test(name) || s?.command === 'ccc')
      .map(([name]) => name);
  } catch {
    return [];
  }
}

/** True when `.mcp.json` names the cocoindex server. */
const usesCocoindex = (root) => cocoindexServers(path.join(root, '.mcp.json')).length > 0;

function searchServer(root, { exec }) {
  if (!usesCocoindex(root)) {
    return result('skip', 'no cocoindex server in .mcp.json');
  }
  const fix = { command: 'ccc daemon restart' };
  try {
    const out = String(exec('ccc', ['status'], { cwd: root, timeout: TIMEOUT_MS })).trim();
    return out ? result('pass', 'the server answers') : result('fail', 'ccc status gave no answer', fix);
  } catch (error) {
    return result('fail', String(error.stderr || error.message).trim(), fix);
  }
}

/** The time of the last write to the index, in ms; 0 with no index file. */
function indexTime(dir) {
  const files = readdirSync(dir).filter((name) => !/\.ya?ml$/u.test(name));
  return Math.max(0, ...files.map((name) => statSync(path.join(dir, name)).mtimeMs));
}

/** The index holds no commit id: it is at HEAD when it was written after the HEAD commit. */
function searchIndex(root, { exec }) {
  const dir = path.join(root, INDEX_DIR);
  if (!usesCocoindex(root) && !existsSync(dir)) {
    return result('skip', 'no code index');
  }
  const fix = { command: 'ccc index' };
  const written = existsSync(dir) ? indexTime(dir) : 0;
  if (!written) {
    return result('warn', 'there is no index', fix);
  }
  const seconds = Number(tryExec(exec, 'git', ['-C', root, 'log', '-1', '--format=%ct', 'HEAD']));
  if (!seconds) {
    return result('skip', 'the HEAD commit was not read');
  }
  return written < seconds * 1000
    ? result('warn', 'the index is older than HEAD', fix)
    : result('pass', 'the index is at HEAD');
}

/** The share of the agent runs of the last days that used code search. A record with no `tools` does not count. */
function searchUse(root) {
  const since = Date.now() - USE_DAYS * 24 * 3600e3;
  const runs = readLines(path.join(root, '.claude', 'swarm', 'usage.jsonl'))
    .filter((r) => r.tools && Date.parse(r.t) >= since)
    .map((r) => searchCalls(r.tools));
  if (runs.length === 0) {
    return result('skip', `no usage record with tool calls in ${USE_DAYS} d`);
  }
  const used = Math.round((100 * runs.filter((r) => r.search > 0).length) / runs.length);
  const sum = (key) => runs.reduce((n, r) => n + r[key], 0);
  const calls = `${sum('search')} calls in ${USE_DAYS} d; Grep ${sum('grep')}, Glob ${sum('glob')}`;
  return result(used < USE_MIN ? 'warn' : 'pass', `search used in ${used}% of agent runs, ${calls}`);
}

const check = (id, title, run) => ({ id, group: 'search', title, blocking: false, run });

export const searchChecks = [
  check('search-server', 'Code search server answers', searchServer),
  check('search-index', 'Code index at HEAD', searchIndex),
  check('search-use', 'Agents use code search', searchUse),
];
