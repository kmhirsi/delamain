// The timeline of the inspector: one card per round of a ticket, newest first. SPEC section 5.3.
import { h } from './dom.mjs';
import { roundFlow } from './flow.mjs';
import { orb, tierBadge } from './marks.mjs';
import { elapsed } from './node.mjs';
import { optimizerRow } from './optimizer-row.mjs';

const STAGES = ['build', 'merge', 'gates', 'review'];

const VERDICTS = {
  pass: { tone: 'green', text: '✓ PASS' },
  fail: { tone: 'red', text: '✕ FAIL' },
  soft: { tone: 'amber', text: '≈ soft FAIL' },
};

const MARKS = { ok: '✓', bad: '✕', active: '●', todo: '○', skip: '⊖' };
const SECOND = 1000;
const MINUTE = 60;

/** `25 s`, `5m`, `1h 12m`. */
function duration(ms) {
  const seconds = Math.round(ms / SECOND);
  if (seconds < MINUTE) {
    return `${seconds} s`;
  }
  const minutes = Math.round(seconds / MINUTE);
  return minutes < MINUTE ? `${minutes}m` : `${Math.floor(minutes / MINUTE)}h ${minutes % MINUTE}m`;
}

/** What became of the part `stage` in `round`. */
function partState({ verdict, stage: stopped }, stage) {
  const at = STAGES.indexOf(stopped ?? 'build');
  const own = STAGES.indexOf(stage);
  if (verdict === 'pass' || own < at) {
    return 'ok';
  }
  const running = verdict === 'running';
  if (own === at) {
    return running ? 'active' : 'bad';
  }
  return running ? 'todo' : 'skip';
}

const IDLE_TEXT = { todo: 'to do', skip: 'not run', active: 'running' };

/** A row: its mark, its words, and at the right its time and cost. */
const row = (state, words, end = null) =>
  h(
    'li',
    { 'data-state': state },
    h('span', { class: 'ev-mark', role: 'img', 'aria-label': state }, MARKS[state]),
    h('span', { class: 'ev-text' }, ...words),
    end ? h('span', { class: 'ev-end' }, end) : null,
  );

/** The row of a recorded agent. It finished, so it does not show running while its part still does. */
const agentRow = (state, { role, ms, costUsd }) =>
  row(state === 'active' ? 'ok' : state, [h('b', {}, role)], `${duration(ms)} · $${(costUsd ?? 0).toFixed(2)}`);

/** The row of a part with no entry of its own. */
const partRow = (state, name) => row(state, [h('b', {}, name), IDLE_TEXT[state] ? ` ${IDLE_TEXT[state]}` : '']);

function mergeRows(round) {
  const state = partState(round, 'merge');
  const mergers = round.agents.filter((a) => a.role === 'merger');
  return mergers.length > 0
    ? [partRow(state, 'merge'), ...mergers.map((a) => agentRow(state, a))]
    : [partRow(state, 'merge')];
}

function gateRows(round) {
  if (round.gates.length === 0) {
    return [partRow(partState(round, 'gates'), 'gates')];
  }
  return round.gates.map(({ cmd, ok, ms }) =>
    row(ok ? 'ok' : 'bad', ['gate ', h('code', {}, cmd), ok ? '' : ' failed'], duration(ms)),
  );
}

function reviewRows(round) {
  const state = partState(round, 'review');
  const reviewers = round.agents.filter((a) => a.role === 'reviewer');
  return reviewers.length > 0 ? reviewers.map((a) => agentRow(state, a)) : [partRow(state, 'review')];
}

/** The rows of a round in the order of the loop. The optimizer works after the verdict. */
function rowsOf(round) {
  const after = new Set(['merger', 'reviewer', 'optimizer']);
  return [
    ...round.agents.filter((a) => !after.has(a.role)).map((a) => agentRow('ok', a)),
    ...mergeRows(round),
    ...gateRows(round),
    ...reviewRows(round),
    ...round.agents.filter((a) => a.role === 'optimizer').map((a) => agentRow('ok', a)),
  ];
}

/** The agents that work now, each with its orb and its last tool. */
function liveRows(agents, stepAt, models) {
  return agents.map(({ role, model, tool }) =>
    h(
      'li',
      { class: 'live' },
      orb({ model, models, role, size: 32 }),
      h(
        'span',
        { class: 'ev-text' },
        h('b', {}, role),
        ' ',
        h('code', {}, tool ? `${tool.name} ${tool.target}` : 'no tool call yet'),
      ),
      h('span', { class: 'ev-end' }, elapsed(stepAt)),
    ),
  );
}

function findingList(findings) {
  if (findings.length === 0) {
    return null;
  }
  const items = findings.map(({ role, severity, text }) =>
    h(
      'li',
      {},
      h('span', { class: 'tag' }, role),
      severity ? h('span', { class: 'tag severity', 'data-severity': severity }, severity) : null,
      h('span', { class: 'finding' }, text),
    ),
  );
  return h('ul', { class: 'findings', 'aria-label': 'Findings' }, ...items);
}

const sameTier = (a, b) => a.model === b.model && a.effort === b.effort;

/** Why a soft FAIL leaves the tier where it is; `next` is the round after it. */
function softNote(round, next) {
  if (round.verdict !== 'soft') {
    return null;
  }
  if (next && !sameTier(next.tier, round.tier)) {
    return h('p', { class: 'soft-note' }, 'Soft FAILs in a row: the tier climbed.');
  }
  const cause =
    round.stage === 'gates'
      ? 'a repo gate failed, mostly a mismatch of coder and tester, not a weak model'
      : 'the review found only small, new findings';
  return h('p', { class: 'soft-note' }, `The tier does not climb: ${cause}.`);
}

function verdictChip({ verdict, stage }) {
  const own = VERDICTS[verdict] ?? { tone: stage === 'review' ? 'purple' : 'blue', text: `● ${stage ?? 'build'}` };
  return h('span', { class: 'verdict', 'data-tone': own.tone }, own.text);
}

function card(round, { ticket, next, live, pipeline, models }) {
  const { planned, stepAt } = ticket;
  const running = round.verdict === 'running';
  return h(
    'section',
    { class: 'round', 'data-verdict': round.verdict },
    h(
      'header',
      {},
      h('h3', {}, `Round ${round.round}`),
      tierBadge(round.tier, planned, { models }),
      h('span', { class: 'grow' }),
      verdictChip(round),
    ),
    softNote(round, next),
    running ? roundFlow(ticket, { agents: live, pipeline, models }) : null,
    h('ul', { class: 'events' }, ...rowsOf(round), ...(running ? liveRows(live, stepAt, models) : [])),
    findingList(round.findings),
  );
}

/** The total the ticket waited for the test locks; null with no record. */
function waitedNote(waited) {
  if (!waited) {
    return null;
  }
  const { runnerMs, agentMs } = waited;
  const split = `runner ${duration(runnerMs)}, agents ${duration(agentMs)}`;
  return h('p', { class: 'muted' }, `Waited for locks: ${duration(runnerMs + agentMs)} (${split})`);
}

/**
 * The cards of the rounds of `ticket`, newest first.
 * @param {import('../webui-features.mjs').Ticket} ticket
 * @param {{ role: string, model: string | null, tool: { name: string, target: string } | null }[]} live the
 * agents that work on the ticket now
 * @param {import('./stages.mjs').WebuiPipeline | null} [pipeline] that of the ticket
 * @param {{ tier: string, label: string }[]} [models] those of the Provider of its run
 * @param {(path: string, body: object) => unknown} [post] sends the Undo of an optimizer answer
 */
export function timeline(ticket, live, pipeline, models, post) {
  const history = ticket.history ?? [];
  const cards = history.map((round, i) => card(round, { ticket, next: history[i + 1], live, pipeline, models }));
  const none = h('p', { class: 'muted' }, 'No round is recorded.');
  const rows = cards.length > 0 ? cards.toReversed() : [none];
  const answers = (ticket.optimizer ?? []).toReversed().map((answer) => optimizerRow(answer, post));
  return h('div', { class: 'timeline' }, ...[waitedNote(ticket.waited), ...answers, ...rows].filter(Boolean));
}
