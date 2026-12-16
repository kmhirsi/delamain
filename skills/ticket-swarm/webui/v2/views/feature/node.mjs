// The full node of a ticket on the Feature view: its phase track, phase line, places, tier badge, pips, cost and
// foot line. SPEC sections 4.4, 4.5 and 5.10. The import has no DOM access, so Node can test it.
import { h } from '../../shell/dom.mjs';
import { nodeLabel } from './graph.mjs';
import { modelsOf } from '../../shell/provider-mark.mjs';
import { humanProof, openProof } from '../inbox/proof-viewer.mjs';
import { isDone, ticketState } from '../map/lanes.mjs';
import { dropGateMark, etaText, gateText, keptGateMark } from './gate-mark.mjs';
import { humanCoin, orb, pips, stateMark, tierBadge, unitMark } from '../../shell/marks.mjs';
import { checkStages, pipelineOf, stageIndex, stageKindOf } from '../../../agents/webui-stages.mjs';
import { lockWaitText, placeText, waitedText } from '../../shell/status.mjs';

/** The width of the segment of a stage kind, in shares; 1 for the rest. */
const SHARES = { work: 2, review: 1.5 };

/** The phase track of a pipeline: the work, each check stage in its order, the land. */
const phasesOf = (pipeline) => [
  { name: 'build', kind: 'work' },
  ...checkStages(pipeline).map(({ id, kind }) => ({ name: id, kind })),
  { name: 'land', kind: 'land' },
];

/** The segment of the step of `ticket`; with no step, that of the first review for a ticket in review. */
function phaseAt(ticket, { phases, state, pipeline }) {
  if (ticket.step === 'squash') {
    return phases.length - 1;
  }
  const kind = stageKindOf(ticket.step);
  if (kind) {
    return stageIndex(checkStages(pipeline), kind, ticket.history?.at(-1)) + 1;
  }
  return !ticket.step && state === 'review'
    ? Math.max(
        phases.findIndex((p) => p.kind === 'review'),
        0,
      )
    : 0;
}

/** Segments before `at` are done; the one at `at` is active when `running`. */
const track = (phases, at, running = false) =>
  phases.map((_, i) => {
    if (i < at) {
      return 'done';
    }
    return running && i === at ? 'active' : 'todo';
  });

const MINUTE = 60e3;

/** `3m`, `1h 12m`; empty for no date. */
export function elapsed(at, now = Date.now()) {
  const minutes = Math.floor((now - Date.parse(at)) / MINUTE);
  if (!Number.isFinite(minutes) || minutes < 0) {
    return '';
  }
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export const isHuman = (ticket) => String(ticket.planned).toLowerCase() === 'human';

/**
 * True once an agent or the runner has taken the ticket up. Until then it has no phase track: the pipeline it
 * will run is not known (its unit may change it), and five empty bars on every waiting node are noise.
 */
export const started = (ticket, look) =>
  !['blocked', 'held', 'ready'].includes(look) || ticket.round > 0 || Boolean(ticket.step);

/** How many open tickets of `siblings` wait on `ticket`, through any chain of blockers. */
export function gatesOf(ticket, siblings = []) {
  const behind = new Set();
  const queue = [ticket.n];
  while (queue.length > 0) {
    const at = queue.pop();
    for (const t of siblings) {
      if (!behind.has(t.n) && t.blockedBy?.includes(at) && !isDone(t)) {
        behind.add(t.n);
        queue.push(t.n);
      }
    }
  }
  return behind.size;
}

/** What the coin of a person's ticket shows, or null for none: due once the ticket is ready and nobody took it. */
export function coinState(ticket, look, siblings) {
  if (!isHuman(ticket) || look === 'done') {
    return null;
  }
  return { due: look === 'held' || look === 'needs', gates: gatesOf(ticket, siblings) };
}

/** The coin element of a person's ticket, or null. */
export const coinOf = (ticket, look, siblings) => {
  const state = coinState(ticket, look, siblings);
  return state && humanCoin(state);
};

function doneLine({ round }) {
  if (!round) {
    return 'landed';
  }
  return `landed in ${round} round${round === 1 ? '' : 's'}`;
}

/**
 * Why the run of `ticket` cannot work on it now: its runner crashed, or a pause holds it with no agent. Null when
 * the run can.
 * @returns {string | null}
 */
export function haltOf(ticket, model) {
  const run = model.runs?.find((r) => r.key === ticket.run);
  if (run?.died) {
    return 'waits for you: the runner crashed';
  }
  if (!run?.pause || agentsOf(ticket, model).length > 0) {
    return null;
  }
  // The runner ends an auto pause itself.
  return run.pause.by === 'auto' ? 'paused: waits for a slot' : 'paused: waits for you';
}

/** The track and line of a ticket where no agent and no runner works on it. */
function idle(ticket, { state, segments, halt }) {
  if (state === 'stopped') {
    return { segments, line: 'stopped · waits for you' };
  }
  if (state === 'need' || isHuman(ticket)) {
    return { segments, line: 'waits for you' };
  }
  const open = ticket.openBlockers ?? ticket.blockedBy ?? [];
  if (open.length > 0) {
    return { segments, line: `blocked by ${open.map((n) => `#${n}`).join(' ')}` };
  }
  const line = halt ?? (state === 'blocked' ? 'held: waits for you' : 'ready: waits for a free slot');
  return { segments, line };
}

/**
 * The phase line of a ticket that waits for a lock: `gates · waiting 1m 20s`, its wait measured at the snapshot
 * (`waitedMs`) when it has one; with no place in line, the old text.
 */
const waitLine = (name, wait, now) =>
  Number.isInteger(wait.ahead)
    ? `${name} · waiting ${waitedText(Number.isFinite(wait.waitedMs) ? wait.waitedMs : now - Date.parse(wait.since))}`
    : lockWaitText(wait, now);

/** The line of a phase at work: `gates · 62% · 2/3` while the runner tests, else the phase and its time. */
function workLine(ticket, name, now) {
  const { gate } = ticket;
  if (ticket.step === 'gates' && gate) {
    return [name, gateText(gate), `${gate.i}/${gate.of}`].join(' · ');
  }
  return [name, elapsed(ticket.stepAt, now)].filter(Boolean).join(' · ');
}

/**
 * The phase track of a ticket and the line below it: the active phase and its time, or why nothing runs.
 * @param {{ state?: string | null, status?: string | null, phase?: string | null, step?: string | null,
 *   stepAt?: string | null, round?: number, planned?: string | null, blockedBy?: number[],
 *   openBlockers?: number[], lockWait?: { name: string, since: string } | null, pipeline?: import('../../../agents/webui-stages.mjs').WebuiPipeline | null }} ticket the phases come
 * from its `pipeline`; the default with none
 * @param {number} [now] the time the line counts to
 * @param {string | null} [halt] why the run cannot work on the ticket, from `haltOf`
 * @returns {{ segments: ('done' | 'active' | 'todo')[], line: string }}
 */
export function phaseOf(ticket, now = Date.now(), halt = null) {
  const { pipeline } = ticket;
  const phases = phasesOf(pipeline);
  if (isDone(ticket)) {
    return { segments: track(phases, phases.length), line: doneLine(ticket) };
  }
  const state = ticketState(ticket);
  const at = phaseAt(ticket, { phases, state, pipeline });
  const waits = ticket.phase === 'resume' || ticket.state === 'resume';
  const works = !waits && (state === 'progress' || state === 'review');
  if (works && !halt) {
    const name = phases[at].name;
    const line = ticket.lockWait ? waitLine(name, ticket.lockWait, now) : workLine(ticket, name, now);
    return { segments: track(phases, at, true), line };
  }
  return idle(ticket, { state: waits || works ? 'ready' : state, segments: track(phases, at), halt });
}

/**
 * The look of a node, one per row of the table of SPEC 4.5.
 * @returns {'blocked' | 'held' | 'ready' | 'progress' | 'review' | 'done' | 'needs' | 'stopped'}
 */
export function lookOf(ticket, siblings) {
  const state = ticketState(ticket, siblings);
  if (state === 'need') {
    return 'needs';
  }
  const own = ticket.phase === 'resume' ? 'ready' : state;
  if (own === 'progress' && ticket.step === 'review') {
    return 'review';
  }
  if (own !== 'ready') {
    return own;
  }
  // A blocker outside the feature is no sibling.
  if (ticket.openBlockers?.length > 0) {
    return 'blocked';
  }
  return isHuman(ticket) && ticket.phase !== 'resume' ? 'held' : 'ready';
}

/** The agents at work on `ticket`, the reviewer first. */
export function agentsOf(ticket, model) {
  const mine = ticket.agents ?? (model.hive?.agents ?? []).filter((a) => a.ticket === ticket.n && a.key === ticket.run);
  return mine.toSorted((a, b) => Number(b.role === 'reviewer') - Number(a.role === 'reviewer'));
}

/** Whether the node of `ticket` shows its gate mark: the runner tests it and no agent works on it. */
export const gating = (ticket, { look, agents, halt }) =>
  Boolean(ticket.gate) &&
  ticket.step === 'gates' &&
  !halt &&
  agents.length === 0 &&
  ['progress', 'review'].includes(look);

/** Whether the runner waits for a lock for `ticket`: it has a lock wait and no agent works on it. */
const queued = (ticket, { look, agents, halt }) =>
  Boolean(ticket.lockWait) && !halt && agents.length === 0 && ['progress', 'review'].includes(look);

/**
 * The bubble of a wait for a lock: an hourglass, its place in line (`2nd in line`), and a dot per wait before it.
 * @param {{ name?: string, since?: string, ahead?: number, waitedMs?: number }} lockWait
 */
export function queueBubble(lockWait) {
  const ahead = Math.max(0, Math.floor(Number(lockWait?.ahead) || 0));
  const place = `${placeText(ahead)} in line`;
  const dots = Array.from({ length: ahead }, () => h('i', {}));
  const lock = lockWait?.name === 'browser' ? 'browser' : 'test';
  return h(
    'span',
    { class: 'queue-bubble', 'data-ahead': ahead, title: `${place} in the ${lock} queue` },
    h('span', { class: 'hourglass', 'aria-hidden': 'true' }, '⧗'),
    ` ${place}`,
    ...(ahead > 0 ? [h('span', { class: 'queue', 'aria-hidden': 'true' }, ...dots)] : []),
  );
}

/** The place of the gate mark of `ticket`, the same on each redraw. */
export const gatePlace = (ticket) => `${ticket.run ?? ''}#${ticket.n}`;

/** The gate mark while the runner tests the ticket, the orb of the agent while a model works on it, else the state mark. */
function stateIcon(ticket, { look, agents, model, models, halt }) {
  if (gating(ticket, { look, agents, halt })) {
    return keptGateMark(gatePlace(ticket), ticket.gate, { size: 'node' });
  }
  if (queued(ticket, { look, agents, halt })) {
    return keptGateMark(gatePlace(ticket), { mode: 'waiting', ahead: ticket.lockWait.ahead }, { size: 'node' });
  }
  dropGateMark(gatePlace(ticket), { size: 'node' });
  const [first] = agents;
  if (!first?.model || !['progress', 'review'].includes(look)) {
    return stateMark(look);
  }
  const selected = model.webui?.selected === ticket.run ? model.run?.agents : null;
  const state = selected?.find((a) => a.ticket === ticket.n && a.role === first.role)?.state;
  const paused = Boolean(model.runs?.find((r) => r.key === ticket.run)?.pause);
  return orb({
    model: first.model,
    models,
    role: state === 'lock' ? 'lock' : first.role,
    idle: paused || state === 'lock' || state === 'paused',
  });
}

/** The agents at work, else the runner step, else why the ticket needs the owner. */
function footLine(ticket, { look, agents, halt }) {
  if (agents.length > 0) {
    const cells = agents.map(({ role, tool, lockWait }) => {
      const call = tool ? `${tool.name} ${tool.target}` : 'no tool call yet';
      const wait = lockWait ? [queueBubble(lockWait), ' '] : [];
      const words = [h('b', {}, role), ' ', ...wait, h('code', {}, call)];
      return h('span', { class: 'cut', title: `${role}: ${call}` }, ...words);
    });
    return h('div', { class: 'node-foot' }, ...cells);
  }
  if (look === 'needs' || look === 'stopped') {
    const reason = ticket.reason ?? (look === 'stopped' ? 'stopped' : 'waits for you');
    return h('div', { class: 'node-foot note', title: reason }, h('span', { class: 'cut' }, reason));
  }
  // A ticket that waits for a lock names who is ahead: the runner does not test then.
  if (queued(ticket, { look, agents, halt })) {
    return lockFoot(ticket.lockWait);
  }
  const runs = !halt && !ticket.lockWait && ['progress', 'review'].includes(look) && ticket.step;
  if (runs && gating(ticket, { look, agents, halt })) {
    return gateFoot(ticket.gate);
  }
  const doing = ticket.step === 'gates' ? 'runner testing' : `runner · ${ticket.step}`;
  return runs ? h('div', { class: 'node-foot' }, h('span', { class: 'cut' }, doing)) : null;
}

/** Who holds the lock: `#318 (testing)`, `#316 (coder)`; null with no holder. */
function holderText(holder) {
  if (!holder) {
    return null;
  }
  const who = holder.ticket ? `#${holder.ticket}` : 'a command';
  const what = holder.testing ? 'testing' : holder.role;
  return what ? `${who} (${what})` : who;
}

/** The foot line of a ticket that waits for a lock: `behind #318 (testing) · #316`. */
function lockFoot({ holder, queue = [] }) {
  const ahead = [holderText(holder), ...queue.map((n) => (n ? `#${n}` : 'a command'))].filter(Boolean);
  const text = ahead.join(' · ');
  const words = ahead.length > 0 ? [h('b', {}, 'behind'), ` ${text}`] : ['next in the queue'];
  return h('div', { class: 'node-foot lock-foot' }, h('span', { class: 'cut', title: `behind ${text}` }, ...words));
}

/** The foot line of a ticket at the gates: the command, and the time left when it is known. */
function gateFoot({ cmd, eta }) {
  const left = etaText(eta);
  const words = [h('b', {}, 'runner'), ' ', h('code', {}, cmd), ...(left ? [` · ${left}`] : [])];
  return h('div', { class: 'node-foot gate-foot' }, h('span', { class: 'cut', title: cmd }, ...words));
}

/** The phase track as a bar: one cell per segment, as wide as the share of its stage kind. */
export function phaseBar(pipeline, segments) {
  const cells = segments.map((segment) => h('i', { class: segment }));
  const shares = phasesOf(pipeline).map(({ kind }) => `${SHARES[kind] ?? 1}fr`);
  const columns = `grid-template-columns:${shares.join(' ')}`;
  return h('span', { class: 'progress', 'data-parts': true, 'aria-hidden': 'true', style: columns }, ...cells);
}

/** The places of a ticket in progress, each with its `Part › Area` name and the link to its area; none when done. */
export const placeLinks = (ticket, look) =>
  (look === 'done' ? [] : (ticket.places ?? [])).map(({ part, area }) => ({
    name: `${part} › ${area}`,
    href: `#codebase/${encodeURIComponent(part)}/${encodeURIComponent(area)}`,
  }));

/** The places line of a node, or null. A node is a link, so the places are no links. */
function placeLine(places) {
  const cells = places.map(({ name }) => h('span', { class: 'cut', title: name }, name));
  return cells.length > 0 ? h('span', { class: 'node-places' }, ...cells) : null;
}

/** Makes the coin of a person's ticket open its proof, not select the node. */
function proofCoin(coin, at) {
  if (!coin) {
    return [];
  }
  coin.setAttribute('role', 'button');
  coin.setAttribute('tabindex', '0');
  const show = (event) => {
    event.preventDefault();
    event.stopPropagation();
    void openProof(at);
  };
  coin.addEventListener('click', show);
  coin.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      show(event);
    }
  });
  return [coin];
}

/** The node of ticket `ticket` of `feature`, a link that selects it. */
export function ticketNode(ticket, { feature, model, selected }) {
  const look = lookOf(ticket, feature.tickets);
  const halt = haltOf(ticket, model);
  // A dead runner has no agent at work.
  const agents = halt ? [] : agentsOf(ticket, model);
  const pipeline = pipelineOf(ticket, model);
  const models = modelsOf(model, ticket.run ?? `p${feature.n}`);
  const { segments, line } = phaseOf({ ...ticket, pipeline }, Date.now(), halt);
  const title = ticket.title ?? '';
  const bar = started(ticket, look) ? phaseBar(pipeline, segments) : null;
  const coin = proofCoin(coinOf(ticket, look, feature.tickets), humanProof(model, feature.n, ticket.n));
  const name = h('span', { class: 'node-name' }, h('b', {}, `#${ticket.n}`), ' ', title);
  const cost = ticket.costUsd ? h('span', {}, `$${ticket.costUsd.toFixed(2)}`) : null;
  const rounds = ticket.round ? [h('span', {}, `R${ticket.round}`), pips(ticket.history)] : [];
  const places = placeLinks(ticket, look);
  const label = [nodeLabel(ticket, feature.tickets, models), line, ...places.map((p) => p.name)].join(', ');
  return h(
    'a',
    {
      class: 'node',
      'data-n': ticket.n,
      'data-state': look,
      href: `#feature/${feature.n}?sel=${ticket.n}`,
      title: `#${ticket.n} ${title}`,
      'aria-label': label,
      'aria-current': selected === ticket.n ? 'true' : null,
    },
    h(
      'span',
      { class: 'node-title' },
      stateIcon(ticket, { look, agents, model, models, halt }),
      name,
      queued(ticket, { look, agents, halt }) ? queueBubble(ticket.lockWait) : null,
    ),
    h('span', { class: 'node-phase' }, ...(bar ? [bar] : []), line),
    placeLine(places),
    ...coin,
    h(
      'span',
      { class: 'node-meta' },
      tierBadge(ticket.tier, ticket.planned, { models }),
      unitMark(ticket.unit),
      h('span', { class: 'grow' }),
      ...rounds,
      cost,
    ),
    footLine(ticket, { look, agents, halt }),
  );
}
