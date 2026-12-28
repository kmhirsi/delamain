import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { namesGroup } from '../../update-gh-board/gh-command.mjs';
import { readMark, refuseSharedText } from '../../update-gh-board/private-mark.mjs';
import { AGENT_DENY, ORCH_DENY } from '../providers/shared.mjs';
import { brokenRule } from './command-rules.mjs';
import { ORCHESTRATOR, WORKER } from './guard-kinds.mjs';
import { brokenRemoteRule } from './remote-rules.mjs';
import { commandsOf, isHidden, namesOf, programAt } from './shell-words.mjs';

const RULES = { [WORKER]: AGENT_DENY, [ORCHESTRATOR]: ORCH_DENY };

const PUSH = ['Bash(git push:*)'];
const NO_PUSH = 'agents do not push: delamain swarm publish, and the owner approves it.';
const REPO_ENV = /^(?:\$env:)?GH_(?:REPO|HOST)(?:=|$)/iu;

function refusedGh(args, { root, env }) {
  try {
    refuseSharedText(root, args, { agent: true, repo: env.GH_REPO });
    return null;
  } catch (error) {
    return error.message;
  }
}

function refusedSegment(tokens, context) {
  if (tokens.includes('publish') && tokens.some((token) => token.startsWith('--approve'))) {
    return 'only the owner approves a publish.';
  }
  if (tokens.some((token) => REPO_ENV.test(token))) {
    return 'Delamain sets which repo gh writes to, so agents leave GH_REPO and GH_HOST alone.';
  }
  const first = programAt(tokens);
  const hidden = isHidden(tokens[first] ?? '') ? first : null;
  for (const [at, token] of tokens.entries()) {
    const args = tokens.slice(at + 1);
    const names = namesOf(token);
    const isGh = names.includes('gh') ? at === 0 || namesGroup(args) : at === hidden && namesGroup(args);
    const reason = isGh ? refusedGh(args, context) : null;
    if (reason) {
      return reason;
    }
  }
  return null;
}

function refusedInPrivate(commands, context) {
  if (!readMark(context.root)) {
    return null;
  }
  const pushes = brokenRule(commands, PUSH) ? NO_PUSH : null;
  for (const tokens of commands) {
    const reason = pushes ?? refusedSegment(tokens, context);
    if (reason) {
      return `Refused in private mode: ${reason.replace(/^Refused in private mode: /u, '')}`;
    }
  }
  return null;
}

export function refusedCommand(command, { root, env = process.env, kind, shell }) {
  const commands = commandsOf(command, shell);
  const reason = refusedInPrivate(commands, { root, env });
  if (reason || !RULES[kind]) {
    return reason;
  }
  const role = { orchestrator: kind === ORCHESTRATOR };
  const rule = brokenRule(commands, RULES[kind], role) ?? brokenRemoteRule(commands, role);
  return rule && `Refused: "${rule}" is kept from agents, however it is written. Do not try it another way.`;
}

function answer(text, kind) {
  try {
    const { cwd, tool_name: shell, tool_input: input } = JSON.parse(text);
    return refusedCommand(input?.command ?? '', { root: cwd ?? process.cwd(), kind, shell });
  } catch (error) {
    return `This command could not be read, so it does not run: ${error.message}`;
  }
}

function main() {
  const reason = answer(readFileSync(0, 'utf8'), process.argv[2]);
  if (reason) {
    process.stderr.write(`${reason}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && realpathSync(import.meta.filename) === realpathSync(path.resolve(process.argv[1]))) {
  main();
}
