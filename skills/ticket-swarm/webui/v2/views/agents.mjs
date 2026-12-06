// The Agents view of Web UI v2: the models, the legend of the tier badge, how a ticket runs, and the roles. SPEC
// section 5.6; the styles are in `agents.css`.
import { EFFORTS, MODELS } from '../../../runner/ladder.mjs';
import { newAgentButton } from '../agent-new.mjs';
import { h, icon } from '../dom.mjs';
import { modelName, orb, tierBadge } from '../marks.mjs';
import { pipelineEditor } from '../pipeline-editor.mjs';
import { ask } from '../ticket-actions.mjs';

/** The files a role with its own worktree writes. */
const FILES = { coder: 'source and docs', tester: 'test files', merger: 'files in conflict' };
/** The tier of a role that does not climb the ladder and has no pin. */
const OWN_TIER = {
  optimizer: (models) => `own tier: ${modelName('sonnet', models)} medium`,
  orchestrator: () => 'your session model',
};

/** One line per step of the loop: who runs, what a FAIL does, when the tier climbs. */
const STEPS = [
  [
    'Coder and tester',
    'Two agents write the source and the tests at the same time, each in its own worktree. After a FAIL, only the roles that the findings name run again.',
  ],
  [
    'Merge',
    'The runner merges the base, the coder and the tester into the ticket branch. The merger settles a conflict once.',
  ],
  [
    'Gates',
    'The runner runs the repo checks. A failure is a soft FAIL: the output goes back to the workers. The tier climbs only after repeated soft FAILs.',
  ],
  [
    'Review',
    'The reviewer, read-only, checks the diff against the ticket. A FAIL goes back to the named roles and climbs one rung. A FAIL on the last rung stops the ticket.',
  ],
  ['Land', 'The runner makes one squash commit on the base, closes the issue and removes the worktrees.'],
];

const capital = (word) => word.charAt(0).toUpperCase() + word.slice(1);
const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;
const duration = (ms) => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)}m`);

/** Shows the definition file of a role. The server gives its path. */
async function openFile(role, file) {
  let detail;
  try {
    const response = await fetch(`/agent-file?${new URLSearchParams({ role })}`);
    detail = await response.json();
  } catch (error) {
    detail = { error: error.message };
  }
  const body = detail.error ? h('p', {}, detail.error) : h('pre', { class: 'fix-file' }, detail.text);
  ask(detail.file ?? file, [body], {});
}

function passRate({ passed, rounds }) {
  const share = rounds > 0 ? Math.round((100 * passed) / rounds) : 0;
  const counts =
    rounds > 0 ? [h('b', {}, `${share}%`), ` ${passed} of ${rounds} rounds`] : ['no rounds in the last 30 days'];
  return h(
    'div',
    { class: 'pass-rate' },
    h('p', {}, h('span', {}, 'Round pass rate'), h('span', {}, ...counts)),
    h('meter', { min: 0, max: 100, value: share, 'aria-label': `Round pass rate ${share}%` }),
  );
}

/** The sentences of a text, without their full stops. */
const sentences = (text) =>
  (text ?? '')
    .split(/(?<=\.)\s+/u)
    .map((line) => line.replace(/\.$/u, ''))
    .filter(Boolean);

/** The "Learned here" lessons of a card. The place stays, empty with no lesson. */
function learned(lessons = []) {
  const items = lessons.map((lesson) => h('li', {}, `Learned here: ${lesson.title ?? lesson}`));
  return h('ul', { class: 'learned' }, ...items);
}

function modelCard(model, models) {
  const { tier } = model;
  const name = modelName(tier, models);
  const first = MODELS.indexOf(tier) * EFFORTS.length + 1;
  const rungsText = `rungs ${first} to ${first + EFFORTS.length - 1}`;
  const words = h('div', {}, h('h3', {}, name), h('p', {}, rungsText));
  const cost = h('strong', {}, money(model.meanCost));
  const top = h(
    'header',
    {},
    h('span', { class: 'letter', 'aria-hidden': 'true' }, name.charAt(0)),
    words,
    h('div', { class: 'cost' }, cost, h('p', {}, 'per agent run')),
  );
  const when = sentences(model.planWhen).map((line) => h('li', {}, line));
  return h(
    'article',
    { class: `model-card c-${tier}`, 'data-model': tier },
    top,
    passRate(model),
    h('h4', {}, 'Plan it when'),
    h('ul', { class: 'plan-when' }, ...when),
    learned(model.lessons),
  );
}

function rung(model, effort, models) {
  return h(
    'li',
    {},
    // With no planned model, the badge shows no climb.
    tierBadge({ model, effort }, null, { mini: true, models }),
    h('span', {}, effort),
  );
}

const arrow = () => h('li', { class: 'next', 'aria-hidden': 'true' }, '›');

/** The rungs of a model, then the arrow to the next part. */
function rungsOf(model, models) {
  const own = EFFORTS.map((effort) => rung(model, effort, models));
  own.push(arrow());
  return own;
}

function legend(models) {
  const rungs = MODELS.flatMap((model) => rungsOf(model, models));
  const stop = h('span', { class: 'stop' }, icon('died'), 'stop');
  const words = h(
    'div',
    {},
    h('h2', {}, 'How to read a tier'),
    h(
      'p',
      {},
      'The label is the model, in its colour. The bars are the effort. A FAIL climbs one rung to the right. A FAIL on the last rung stops the ticket.',
    ),
  );
  return h(
    'section',
    { class: 'agents-card tier-legend' },
    words,
    h('ol', {}, ...rungs, h('li', {}, stop)),
    h('p', { class: 'person' }, tierBadge(null, 'Human'), 'never swarmed'),
  );
}

function flow(editor) {
  const steps = STEPS.map(([name, text]) => h('li', {}, h('b', {}, name), h('p', {}, text)));
  return h('section', { class: 'agents-card how' }, h('h2', {}, 'How a ticket runs'), editor, h('ol', {}, ...steps));
}

/** The first sentence of a description that says what the agent does. */
function jobOf(description) {
  const all = description.split(/(?<=\.)\s+/u);
  return all.find((line) => !/^(?:Ticket-swarm|Read-only|Used only)/u.test(line)) ?? description;
}

function tierOf({ role, pinned }, models) {
  if (pinned) {
    return `pinned ${modelName(pinned, models)}`;
  }
  return OWN_TIER[role]?.(models) ?? 'ladder tier';
}

function numbersOf({ runs, meanMs, meanCost }) {
  const count = `${runs} ${runs === 1 ? 'run' : 'runs'}`;
  return runs > 0 ? `${count} · ${duration(meanMs)} · ${money(meanCost)}` : count;
}

function roleCard(entry, models) {
  const { role, description, access, file } = entry;
  const name = capital(role);
  const open = h(
    'button',
    { type: 'button', class: 'open-file', title: `Open ${file}`, 'aria-label': `Open ${file}` },
    icon('file'),
  );
  open.addEventListener('click', () => void openFile(role, file));
  const files = access === 'own worktree' && FILES[role] ? ` · ${FILES[role]}` : '';
  const rows = [
    ['Access', `${access}${files}`],
    ['Runs at', tierOf(entry, models)],
    ['Last 30 d', numbersOf(entry)],
  ];
  return h(
    'article',
    { class: 'role-card', 'data-role': role },
    h('header', {}, orb({ role, size: 44, still: true, plain: true }), h('h3', {}, name), open),
    h('p', { class: 'job' }, jobOf(description)),
    h('dl', {}, ...rows.flatMap(([term, value]) => [h('dt', {}, term), h('dd', {}, value)])),
    learned(entry.lessons),
  );
}

function cards({ models: stats, roles }, models, editor) {
  return [
    h('h2', { class: 'agents-label' }, 'Models: the 9 rungs of the ladder'),
    h('div', { class: 'model-cards' }, ...stats.map((model) => modelCard(model, models))),
    legend(models),
    flow(editor),
    h('div', { class: 'roles-head' }, h('h2', { class: 'agents-label' }, 'Roles'), newAgentButton()),
    h('div', { class: 'role-cards' }, ...roles.map((role) => roleCard(role, models))),
  ];
}

function head(status) {
  const free = status ? `${status.free} free ${status.free === 1 ? 'slot' : 'slots'}` : null;
  return h(
    'header',
    { class: 'agents-head' },
    h('h1', {}, 'Agents'),
    h('p', {}, 'Who can work, and what each is good at.'),
    status ? h('span', { class: 'at-work' }, `${status.agents} at work · ${free}`) : null,
  );
}

export function render(el, model, nav) {
  const roster = model?.roster;
  const status = model?.status;
  const models = model?.provider?.models;
  const labels = models?.map(({ label }) => label);
  const seen = JSON.stringify([roster ?? null, status?.agents, status?.free, labels]);
  const old = el.querySelector(':scope > .agents');
  // An unchanged view stays, so that a button keeps its focus.
  if (old?.dataset.seen === seen) {
    return;
  }
  const parts = roster
    ? cards(roster, models, pipelineEditor(nav.inspector, !old?.querySelector('.pipe-editor')))
    : [h('p', {}, 'No agent data yet.')];
  el.replaceChildren(head(status), h('div', { class: 'agents', 'data-seen': seen }, ...parts));
}
