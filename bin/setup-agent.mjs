import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { findClaude } from '../skills/ticket-swarm/providers/claude.mjs';
import { configOf } from '../skills/ticket-swarm/health/index.mjs';

export const AGENT_LATER = [
  'To let an agent set up the rest later: npx @kmhirsi/delamain setup --agent',
  'or open the Web UI (npx @kmhirsi/delamain webui) and press Let Delamain set it up.',
];

export const agentQuestion = (left) =>
  [
    `Let Claude Code set up the ${left} ${left === 1 ? 'thing' : 'things'} left?`,
    'It opens a Claude Code session in this repo with the setup prompt: it writes the missing files, installs the hooks and tools, and runs the gates.',
    'Claude Code asks you before each file it writes and each command it runs. [y/N] ',
  ].join('\n');

async function askLine(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

const runClaude = (bin, prompt, cwd) => spawnSync(bin, [prompt], { cwd, stdio: 'inherit' }).status ?? 1;

const interactiveTerminal = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);

export async function offerAgent({ root, left, prompt, choice }, deps = {}) {
  const {
    log = console.log,
    tty = interactiveTerminal(),
    ask = askLine,
    claude = () => findClaude(configOf(root) ?? {}),
    run = runClaude,
  } = deps;
  const later = () => {
    for (const line of AGENT_LATER) {
      log(line);
    }
  };
  if (left === 0 || !prompt) {
    return 'done';
  }
  if (choice === false || (choice === undefined && !tty)) {
    later();
    return 'later';
  }
  if (choice === undefined) {
    const answer = String(await ask(`\n${agentQuestion(left)}`)).trim();
    if (!/^y(?:es)?$/iu.test(answer)) {
      later();
      return 'declined';
    }
  }
  let bin;
  try {
    bin = claude();
  } catch (error) {
    log(`Claude Code is not on this machine (${error.message}).`);
    log('Install it (https://claude.com/claude-code), then run: npx @kmhirsi/delamain setup --agent');
    return 'missing';
  }
  log('\nStarting Claude Code with the setup prompt. Leave the session when it is done.');
  const code = run(bin, prompt, root);
  return code === 0 ? 'ran' : 'failed';
}
