import { leftBehind } from '../../runner/interface-files.mjs';

const SWARM = 'node .claude/skills/ticket-swarm/swarm.mjs';
const PLAIN = /^[\w./-]+$/u;
const SHOWN = 6;

function listed(names) {
  const more = names.length - SHOWN;
  return `${names.slice(0, SHOWN).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

function staleWarning(stale) {
  const names = stale.filter((i) => !i.keep).map((i) => i.path?.split(/[/\\]/u).at(-1) ?? i.branch);
  if (names.length === 0) {
    return null;
  }
  const text = `Stale worktrees and ticket branches (${names.length}): ${listed(names)}`;
  return { id: 'stale', text, command: `${SWARM} gc` };
}

function deletion(branches) {
  const of = (remote) => branches.filter((b) => b.remote === remote && PLAIN.test(b.name)).map((b) => b.name);
  const local = of(false);
  const remote = of(true);
  const commands = [
    local.length > 0 ? `git branch -d ${local.join(' ')}` : null,
    remote.length > 0 ? `git push origin --delete ${remote.join(' ')}` : null,
  ];
  return commands.filter(Boolean).join('; ') || null;
}

function branchWarning(branches, inUse) {
  const left = branches.filter((b) => leftBehind(b, inUse));
  if (left.length === 0) {
    return null;
  }
  const names = left.map((b) => `${b.name}${b.remote ? ' (GitHub)' : ''}`);
  const text = `Merged branches left behind (${left.length}): ${listed(names)}`;
  return { id: 'branches', text, command: deletion(left) };
}

export function leftoverWarnings({ stale, branches, closed, liveBases }) {
  return [staleWarning(stale), branchWarning(branches, { closed, liveBases })].filter(Boolean);
}
