import { delamain } from './registry/shared.mjs';

export const HEALTH_COMMAND = delamain('health');

const files = (open) => [open].flat().filter(Boolean);

function fixOf(fix) {
  if (fix?.prompt) {
    return fix.prompt;
  }
  if (fix?.skill) {
    return `/${fix.skill}`;
  }
  if (typeof fix?.command === 'string' && !fix.args) {
    const values = /<[a-z][\w/-]*>/iu.test(fix.command) ? ', with each <value> replaced' : '';
    return `run \`${fix.command}\`${values}`;
  }
  const open = files(fix?.open);
  return open.length > 0 ? `see ${open.map((file) => `\`${file}\``).join(', ')}` : null;
}

function rowLine(check) {
  const who = check.provider ? ` (${check.provider})` : '';
  const fix = fixOf(check.fix);
  return `- ${check.title}${who}: ${check.detail}${fix ? `. Fix: ${fix}` : ''}`;
}

const RULES = [
  'Find the languages, package managers and tools of this repo first: its manifests, lock files, CI workflows and lint or format configs. Do not assume Node.',
  'Write each missing file with short, true content about this repo. Read the code before you describe it. Fill the empty files `delamain setup` wrote too (docs/MAP.md, GLOSSARY.md).',
  `Write docs/MAP.md and docs/STORIES.md with /map-codebase: the Architecture view draws only the format of that skill. Then run \`${delamain('findings')}\` and close the story findings: name the right file of a step, or write a \`Contract:\` line in the map where two parts really talk by a message, an HTTP route, a command or a file.`,
  'Install what is needed (git hooks, linters, formatters, skills). Before each install, say what you install and why.',
  'Choose gates that really run here, and run each one once. When the existing code does not pass a gate, say so and keep the gate: never weaken a gate, lower a rule or add a suppression to make it pass. /setup-coding-standards says how to choose and wire the gates, the hooks and docs/agents/coding-standards.md for any language.',
  'For each lint rule that is off, turn it on when the code can follow it. For the rest, ask me why it is off and save my answer in docs/agents/accepted-lint-rules.json, a JSON list of { "id", "reason", "at" }, where `id` is the id that `delamain health --json` gives in `rules`. Never make up a reason.',
  'Fetch the git submodules before you run a gate. When a gate cannot run because a toolchain is missing, keep the gate, tell me what to install, and report it as not run.',
  'Never write a stub, a placeholder or a fake command only to turn a row green. When a row cannot be fixed for real, leave it and say why.',
  `Run \`${HEALTH_COMMAND}\` after your changes, until every row it counts passes or what is left is explained.`,
  'End with a list: what you changed, what you installed, and what is left and why.',
];

export function setupPrompt(left) {
  if (left.length === 0) {
    return null;
  }
  const things = left.length === 1 ? 'thing' : 'things';
  return [
    'Finish the Delamain setup of this repo, so that every row Health counts passes.',
    '',
    `Health lists ${left.length} ${things} left to set up:`,
    ...left.map(rowLine),
    '',
    'How to work:',
    ...RULES.map((rule, i) => `${i + 1}. ${rule}`),
    '',
    'Do not commit, file tickets or add CI unless I ask.',
    'Ask me before any outward action: no push, no pull request, and no new GitHub issue, label, board or setting beyond what `delamain setup` made.',
  ].join('\n');
}
