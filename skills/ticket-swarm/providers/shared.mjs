// Parts the Provider adapters share: the swarm permission rules and the agent definitions they run with.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { agentFiles } from '../agent-streams/agent-files/agent-files.mjs';

export const SELF = path.resolve(import.meta.dirname, '..', 'swarm.mjs');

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
  // One test file, run by the agent itself; a suite is denied below.
  'Bash(node --test:*)',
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
  // Agents run one test file with `swarm.retest`; a suite takes minutes of the lock. `lock -- npm test` is allowed.
  'Bash(npm test:*)',
  'Bash(npm run test:*)',
  'Bash(npm run test:unit:*)',
  // Merging a parent is the Orchestrator's job, however swarm.mjs is spelled.
  `Bash(node "${SELF}" automerge:*)`,
  'Bash(node *swarm.mjs* automerge*)',
];

/** The rules an Orchestrator on a Provider in turbo is held to: those of `ORCH_DENY` at commit 042bafc. */
export const ORCH_DENY = [
  'Bash(git push:*)',
  'Bash(git rebase:*)',
  'Bash(git branch -D:*)',
  'Bash(git worktree:*)',
  'Bash(gh issue close:*)',
  'Bash(gh issue edit:*)',
  'Bash(gh issue comment:*)',
  'Bash(gh project:*)',
  'Bash(gh pr:*)',
  'Bash(git reset --hard:*)',
  'Bash(git clean:*)',
  'Bash(gh issue delete:*)',
  'Bash(gh repo delete:*)',
];

/** Nobody reads an agent's text: the runner takes the structured result, and the tool calls show the work. */
const SILENT_RULE = `Output: write no text between or after tool calls. No plans, progress notes, explanations or recaps. Your only output is tool calls and the structured result. Keep each result field short and actionable.`;

/** A swarm agent runs with no one to answer: a question it needs answered stops its ticket. */
const NO_ASK_RULE = `Questions: no one answers during a run, and no question tool works. When you cannot go on without an answer, stop and give the question as the reason (\`blocker\` where your result has one).`;

/** The tools an agent gets. Every other tool schema, skill and MCP server only fills its context. */
export const AGENT_TOOLS = 'Bash,Read,Edit,Write,Grep,Glob,Monitor,TaskStop';

/**
 * Agent definitions read from the main checkout, so worktrees on older bases still get current rules; `roots` may
 * list later roots (the base branch's definitions), which add agents the main checkout lacks.
 */
export function agentsJson(roots) {
  const defs = {};
  for (const [name, file] of agentFiles(roots)) {
    if (!name.startsWith('swarm-')) {
      continue;
    }
    const txt = readFileSync(file, 'utf8');
    const m = /^---\r?\n(?<head>[\s\S]*?)\r?\n---\r?\n(?<body>[\s\S]*)$/u.exec(txt);
    const desc = /^description:\s*(?<desc>.*)$/mu.exec(m?.groups.head ?? '')?.groups.desc ?? name;
    const prompt = [(m?.groups.body ?? txt).trim(), NO_ASK_RULE, SILENT_RULE].join('\n\n');
    defs[name] = { description: desc, prompt };
  }
  return JSON.stringify(defs);
}
