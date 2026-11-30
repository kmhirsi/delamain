// What every swarm agent gets: the claude CLI, its rules, tools and definitions.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { run } from '../update-gh-board/board.mjs';

export const SELF = path.join(import.meta.dirname, 'swarm.mjs');

/** Permission rules for every swarm agent; `swarm.allow` adds the repo's own commands. */
export const AGENT_ALLOW = [
  'Bash(git status:*)',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git blame:*)',
  'Bash(git grep:*)',
  'Bash(git ls-files:*)',
  'Bash(git rev-parse:*)',
  'Bash(git merge-base:*)',
  'Bash(git add:*)',
  'Bash(git rm:*)',
  'Bash(git mv:*)',
  'Bash(git commit:*)',
  'Bash(git restore:*)',
  'Bash(git checkout --ours:*)',
  'Bash(git checkout --theirs:*)',
  'Bash(git merge --abort)',
  `Bash(node "${SELF}" lock:*)`,
  `Bash(node "${SELF}" deps)`,
];
export const AGENT_DENY = [
  'Bash(git push:*)',
  'Bash(git rebase:*)',
  'Bash(git branch -D:*)',
  'Bash(git worktree:*)',
  'Bash(gh issue close:*)',
  'Bash(gh issue edit:*)',
  'Bash(gh issue comment:*)',
  'Bash(gh project:*)',
  'Bash(gh pr:*)',
];

/** Nobody reads an agent's text: the runner takes the structured result, and the tool calls show the work. */
const SILENT_RULE = `Output: write no text between or after tool calls. No plans, progress notes, explanations or recaps. Your only output is tool calls and the structured result. Keep each result field short and actionable.`;
/** The tools an agent gets. Every other tool schema, skill and MCP server only fills its context. */
export const AGENT_TOOLS = 'Bash,Read,Edit,Write,Grep,Glob,Monitor,TaskStop';

/** Agent definitions read from the main checkout, so worktrees on older bases still get current rules. */
export function agentsJson(root) {
  const defs = {};
  const dir = path.join(root, '.claude', 'agents');
  for (const f of readdirSync(dir).filter((x) => /^swarm-.*\.md$/u.test(x))) {
    const txt = readFileSync(path.join(dir, f), 'utf8');
    const m = /^---\r?\n(?<head>[\s\S]*?)\r?\n---\r?\n(?<body>[\s\S]*)$/u.exec(txt);
    const desc = /^description:\s*(?<desc>.*)$/mu.exec(m?.groups.head ?? '')?.groups.desc ?? f;
    const prompt = [(m?.groups.body ?? txt).trim(), SILENT_RULE].join('\n\n');
    defs[f.replace(/\.md$/u, '')] = { description: desc, prompt };
  }
  return JSON.stringify(defs);
}

/** The claude binaries of the installed VS Code extensions, newest first. */
function extensionBins(exe) {
  const ext = path.join(homedir(), '.vscode', 'extensions');
  if (!existsSync(ext)) {
    return [];
  }
  return readdirSync(ext)
    .filter((d) => d.startsWith('anthropic.claude-code-'))
    .toSorted()
    .toReversed()
    .map((d) => path.join(ext, d, 'resources', 'native-binary', exe));
}

export function findClaude(cfg) {
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const cands = [process.env.CLAUDE_BIN, cfg.swarm?.claudeBin].filter(Boolean);
  try {
    cands.push(run(process.platform === 'win32' ? 'where' : 'which', ['claude']).split(/\r?\n/u)[0]);
  } catch {
    // Not on PATH: the other places follow.
  }
  cands.push(...extensionBins(exe), path.join(homedir(), '.local', 'bin', exe));
  const hit = cands.find((c) => c && existsSync(c));
  if (!hit) {
    throw new Error('claude CLI not found. Set CLAUDE_BIN or swarm.claudeBin in board.json.');
  }
  return hit;
}
