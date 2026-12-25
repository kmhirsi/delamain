import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { configOf, delamain, result } from '../registry/shared.mjs';

const CLAUDE_BUDGET = 10 * 1024;
const LISTED = 5;

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

const entries = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []);

function listed(names) {
  const more = names.length - LISTED;
  return `${names.slice(0, LISTED).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

const WRITE_RULES = (name) => ({
  prompt: `Write ${name} for this repo: what it is, its layout, the commands to build and test it, and the rules agents must follow. Keep it under ${kb(CLAUDE_BUDGET)}.`,
});

const SHORTEN_RULES = (name) => ({
  prompt: `${name} is over its ${kb(CLAUDE_BUDGET)} budget. Make it shorter: move the detail into docs and link to them from ${name}.`,
});

function rulesFile(root, name, fix) {
  if (!existsSync(path.join(root, name))) {
    return result('fail', `${name} is missing`, fix);
  }
  const { size } = statSync(path.join(root, name));
  const detail = `${kb(size)} of ${kb(CLAUDE_BUDGET)}`;
  return size > CLAUDE_BUDGET ? result('warn', detail, SHORTEN_RULES(name)) : result('pass', detail);
}

export const rulesName = (root, provider) =>
  (provider || configOf(root)?.swarm?.provider) === 'antigravity' ? 'AGENTS.md' : 'CLAUDE.md';

function claudeMd(root, { provider } = {}) {
  if (rulesName(root, provider) === 'CLAUDE.md') {
    return rulesFile(root, 'CLAUDE.md', WRITE_RULES('CLAUDE.md'));
  }
  const outcome = rulesFile(root, 'AGENTS.md', { command: delamain('init --target antigravity') });
  return { title: 'AGENTS.md', ...outcome };
}

export const adrFiles = (root) =>
  entries(path.join(root, 'docs', 'adr'))
    .filter((e) => e.name.endsWith('.md'))
    .map((e) => path.join(root, 'docs', 'adr', e.name));

const DOMAIN = 'Use /domain-modeling';

function glossary(root) {
  return existsSync(path.join(root, 'GLOSSARY.md'))
    ? result('pass', 'GLOSSARY.md')
    : result('warn', 'GLOSSARY.md is missing', {
        prompt: `${DOMAIN} to write GLOSSARY.md: the words of this repo's domain and what each one means.`,
      });
}

function adrs(root) {
  const files = adrFiles(root);
  return files.length > 0
    ? result('pass', `${files.length} in docs/adr`)
    : result('warn', 'no record in docs/adr', {
        prompt: `${DOMAIN} to record the main design decisions of this repo in docs/adr.`,
      });
}

export function healthConfig(root) {
  const file = path.join(root, 'docs', 'agents', 'board.json');
  if (!existsSync(file)) {
    return {};
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8'))?.health ?? {};
  } catch {
    return {};
  }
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

const check = (id, title, run, more = {}) => ({ id, group: 'context', title, blocking: false, run, ...more });

export const contextChecks = [
  check('claude-md', 'CLAUDE.md', claudeMd),
  check('glossary', 'Glossary', glossary, { optional: true }),
  check('adr', 'Decision records', adrs, { optional: true }),
  check('mcp-config', 'MCP config', mcpConfig),
];
