// The health checks of code search: the cocoindex MCP server and its index.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { result, tryExec } from './shared.mjs';

const TIMEOUT_MS = 30e3;
const INDEX_DIR = '.cocoindex_code';

/** True when `.mcp.json` names the cocoindex server. An invalid file is the MCP config check's to name. */
function usesCocoindex(root) {
  try {
    const { mcpServers = {} } = JSON.parse(readFileSync(path.join(root, '.mcp.json'), 'utf8'));
    return Object.entries(mcpServers).some(([name, s]) => /cocoindex/iu.test(name) || s?.command === 'ccc');
  } catch {
    return false;
  }
}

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

const check = (id, title, run) => ({ id, group: 'search', title, blocking: false, run });

export const searchChecks = [
  check('search-server', 'Code search server answers', searchServer),
  check('search-index', 'Code index at HEAD', searchIndex),
];
