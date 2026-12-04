// The health checks of the agent context: the files an agent reads before it works in a repo.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { configOf, result } from './shared.mjs';

const CLAUDE_BUDGET = 10 * 1024;
const DOC_BUDGET = 20 * 1024;
const SKIPPED = new Set(['node_modules', 'dist', 'build', 'vendor', 'coverage', 'legacy']);
const STANDARDS = ['docs/agents/coding-standards.md', 'docs/coding-standards.md', 'CODING_STANDARDS.md'];
/** The folders that hold one folder per feature. */
const FEATURE_DIRS = ['src/features', 'features'];
/** The most names one detail line lists. */
const LISTED = 5;

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

const entries = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []);

function listed(names) {
  const more = names.length - LISTED;
  return `${names.slice(0, LISTED).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

/** The size of the rules file `name` against its budget; `fix` repairs a missing one. */
function rulesFile(root, name, fix) {
  if (!existsSync(path.join(root, name))) {
    return result('fail', `${name} is missing`, fix);
  }
  const { size } = statSync(path.join(root, name));
  const detail = `${kb(size)} of ${kb(CLAUDE_BUDGET)}`;
  return size > CLAUDE_BUDGET ? result('warn', detail, { open: name }) : result('pass', detail);
}

/** `CLAUDE.md`; on Antigravity `AGENTS.md`, since `agy` does not read `CLAUDE.md`. */
function claudeMd(root, { provider } = {}) {
  if ((provider || configOf(root)?.swarm?.provider) !== 'antigravity') {
    return rulesFile(root, 'CLAUDE.md', { skill: '/init' });
  }
  const outcome = rulesFile(root, 'AGENTS.md', { command: 'delamain init --target antigravity' });
  return { title: 'AGENTS.md and its size budget', ...outcome };
}

function mapDoc(root) {
  const file = path.join(root, 'docs', 'MAP.md');
  if (!existsSync(file)) {
    return result('warn', 'docs/MAP.md is missing');
  }
  const text = readFileSync(file, 'utf8');
  const features = FEATURE_DIRS.flatMap((dir) => entries(path.join(root, dir)))
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  const words = new Set(text.toLowerCase().split(/[^\w-]+/u));
  const missing = features.filter((name) => !words.has(name.toLowerCase()));
  if (missing.length > 0) {
    return result('warn', `docs/MAP.md does not name: ${listed(missing)}`, { open: 'docs/MAP.md' });
  }
  return result('pass', features.length > 0 ? `covers ${features.length} feature folders` : 'present');
}

function glossary(root) {
  return existsSync(path.join(root, 'GLOSSARY.md'))
    ? result('pass', 'GLOSSARY.md present')
    : result('warn', 'GLOSSARY.md is missing', { skill: '/domain-modeling' });
}

function adrs(root) {
  const count = entries(path.join(root, 'docs', 'adr')).filter((e) => e.name.endsWith('.md')).length;
  return count > 0
    ? result('pass', `${count} in docs/adr`)
    : result('warn', 'no ADR in docs/adr', { skill: '/domain-modeling' });
}

/** Every Markdown file below `dir`, with no hidden, install or build folder. */
function markdown(dir) {
  return entries(dir).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      return e.name.startsWith('.') || SKIPPED.has(e.name) ? [] : markdown(full);
    }
    return e.isFile() && e.name.endsWith('.md') ? [full] : [];
  });
}

function docSizeIgnore(root) {
  const file = path.join(root, 'docs', 'agents', 'board.json');
  if (!existsSync(file)) {
    return new Set();
  }
  try {
    const list = JSON.parse(readFileSync(file, 'utf8'))?.health?.docSizeIgnore;
    if (!Array.isArray(list)) {
      return new Set();
    }
    return new Set(
      list
        .filter((entry) => typeof entry === 'string')
        .map((entry) => entry.replaceAll('\\', '/').replace(/^\.\//u, '')),
    );
  } catch {
    return new Set();
  }
}

function docSizes(root) {
  const ignore = docSizeIgnore(root);
  const docs = markdown(root);
  const large = docs
    .map((file) => ({
      name: path.relative(root, file).replaceAll('\\', '/'),
      size: statSync(file).size,
    }))
    .filter((doc) => !ignore.has(doc.name) && doc.size > DOC_BUDGET)
    .toSorted((a, b) => b.size - a.size);
  if (large.length === 0) {
    return result('pass', `${docs.length} docs, each within ${kb(DOC_BUDGET)}`);
  }
  const names = listed(large.map((doc) => `${doc.name} (${kb(doc.size)})`));
  return result('warn', `${large.length} over ${kb(DOC_BUDGET)}: ${names}`, {
    open: large[0].name,
  });
}

function codingStandards(root) {
  const found = STANDARDS.find((file) => existsSync(path.join(root, file)));
  return found
    ? result('pass', found)
    : result('warn', 'no coding standards doc', { skill: '/setup-coding-standards' });
}

function mcpConfig(root) {
  const file = path.join(root, '.mcp.json');
  if (!existsSync(file)) {
    return result('skip', 'no .mcp.json');
  }
  const servers = JSON.parse(readFileSync(file, 'utf8'))?.mcpServers;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) {
    return result('fail', '.mcp.json has no mcpServers object', { open: '.mcp.json' });
  }
  const names = Object.keys(servers);
  const broken = names.filter((name) => !servers[name]?.command && !servers[name]?.url);
  if (broken.length > 0) {
    return result('fail', `no command or url: ${listed(broken)}`, { open: '.mcp.json' });
  }
  return result('pass', names.length > 0 ? listed(names) : 'no server');
}

const check = (id, title, run) => ({ id, group: 'context', title, blocking: false, run });

export const contextChecks = [
  check('claude-md', 'CLAUDE.md and its size budget', claudeMd),
  check('map-doc', 'Map doc', mapDoc),
  check('glossary', 'Glossary', glossary),
  check('adr', 'Architecture decision records', adrs),
  check('doc-size', 'Doc sizes', docSizes),
  check('coding-standards', 'Coding standards doc', codingStandards),
  check('mcp-config', 'MCP config', mcpConfig),
];
