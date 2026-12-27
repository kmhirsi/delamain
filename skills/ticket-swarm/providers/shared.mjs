import { readFileSync } from 'node:fs';
import path from 'node:path';
import { agentFiles } from '../agent-streams/agent-files/agent-files.mjs';

export const SELF = path.resolve(import.meta.dirname, '..', 'swarm.mjs');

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
  'Bash(node --test:*)',
];

const SWARM_FORMS = [
  'node *swarm.mjs*',
  'node *cli.mjs* swarm*',
  'delamain* swarm*',
  '*/delamain* swarm*',
  'npx *delamain* swarm*',
];

export const denySwarm = (command) => SWARM_FORMS.map((form) => `Bash(${form} ${command})`);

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
  'Bash(npm test:*)',
  'Bash(npm run test:*)',
  'Bash(npm run test:unit:*)',
  `Bash(node "${SELF}" automerge:*)`,
  ...denySwarm('automerge*'),
  ...denySwarm('publish*'),
];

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
  ...denySwarm('publish*--approve*'),
];

const SILENT_RULE = `Output: write no text between or after tool calls. No plans, progress notes, explanations or recaps. Your only output is tool calls and the structured result. Keep each result field short and actionable.`;

const NO_ASK_RULE = `Questions: no one answers during a run, and no question tool works. When you cannot go on without an answer, stop and give the question as the reason (\`blocker\` where your result has one).`;

export const AGENT_TOOLS = 'Bash,Read,Edit,Write,Grep,Glob,Monitor,TaskStop';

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
