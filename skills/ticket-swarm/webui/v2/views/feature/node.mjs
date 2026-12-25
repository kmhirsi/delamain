import { h } from '../../shell/dom.mjs';
import { nodeLabel } from './graph.mjs';
import { modelsOf } from '../../shell/provider-mark.mjs';
import { demoHref } from '../execution/proof.mjs';
import { isDone, ticketState } from '../map/lanes.mjs';
import { dropGateMark, etaText, gateText, keptGateMark } from './gate-mark.mjs';
import { humanCoin, orb, pips, stateMark, tierBadge, unitMark } from '../../shell/marks.mjs';
import { agentLook } from '../../shell/orb-act.mjs';
import { checkStages, pipelineOf, stageIndex, stageKindOf } from '../../../agents/webui-stages.mjs';
import { lockWaitText, placeText, waitedText } from '../../shell/status.mjs';

const SHARES = { work: 2, review: 1.5 };

const phasesOf = (pipeline) => [
  { name: 'build', kind: 'work' },
  ...checkStages(pipeline).map(({ id, kind }) => ({ name: id, kind })),
  { name: 'land', kind: 'land' },
];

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

export function stagePlace(ticket) {
  const { pipeline } = ticket;
  const phases = phasesOf(pipeline);
  return { phases, at: phaseAt(ticket, { phases, state: ticketState(ticket), pipeline }) };
}

const track = (phases, at, running = false) =>
  phases.map((_, i) => {
    if (i < at) {
      return 'done';
    }
    return running && i === at ? 'active' : 'todo';
  });

const MINUTE = 60e3;

export function elapsed(at, now = Date.now()) {
  const minutes = Math.floor((now - Date.parse(at)) / MINUTE);
  if (!Number.isFinite(minutes) || minutes < 0) {
    return '';
  }
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export const isHuman = (ticket) => String(ticket.planned).toLowerCase() === 'human';

export const started = (ticket, look) =>
  !['blocked', 'held', 'ready'].includes(look) || ticket.round > 0 || Boolean(ticket.step);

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

export function coinState(ticket, look, siblings) {
  if (!isHuman(ticket) || look === 'done') {
    return null;
  }
  return { due: look === 'held' || look === 'needs', gates: gatesOf(ticket, siblings) };
}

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

const HALTS = { auto: 'paused: waits for a slot', orchestrator: 'paused: by the orchestrator' };

const stopsNow = (n, { agents, tests }) => agents.some((a) => a.ticket === n) || tests.includes(n);

export function haltOf(ticket, model) {
  const run = model.runs?.find((r) => r.key === ticket.run);
  if (run?.died) {
    return 'waits for you: the runner crashed';
  }
  if (!run?.pause) {
    return null;
  }
  const { by, mode, stopping } = run.pause;
  const works = stopping ? stopsNow(ticket.n, stopping) : agentsOf(ticket, model).length > 0;
  if (works) {
    return mode === 'hard' ? 'stopping: its work is kept' : null;
  }
  return HALTS[by] ?? 'paused: waits for you';
}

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

const waitLine = (name, wait, now) =>
  Number.isInteger(wait.ahead)
    ? `${name} · waiting ${waitedText(Number.isFinite(wait.waitedMs) ? wait.waitedMs : now - Date.parse(wait.since))}`
    : lockWaitText(wait, now);

function workLine(ticket, name, now) {
  const { gate } = ticket;
  if (ticket.step === 'gates' && gate) {
    return [name, gateText(gate), `${gate.i}/${gate.of}`].join(' · ');
  }
  return [name, elapsed(ticket.stepAt, now)].filter(Boolean).join(' · ');
}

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
  if (ticket.openBlockers?.length > 0) {
    return 'blocked';
  }
  return isHuman(ticket) && ticket.phase !== 'resume' ? 'held' : 'ready';
}

export function agentsOf(ticket, model) {
  const mine = ticket.agents ?? (model.hive?.agents ?? []).filter((a) => a.ticket === ticket.n && a.key === ticket.run);
  return mine.toSorted((a, b) => Number(b.role === 'reviewer') - Number(a.role === 'reviewer'));
}

export const gating = (ticket, { look, agents, halt }) =>
  Boolean(ticket.gate) &&
  ticket.step === 'gates' &&
  !halt &&
  agents.length === 0 &&
  ['progress', 'review'].includes(look);

const queued = (ticket, { look, agents, halt }) =>
  Boolean(ticket.lockWait) && !halt && agents.length === 0 && ['progress', 'review'].includes(look);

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

export const gatePlace = (ticket) => `${ticket.run ?? ''}#${ticket.n}`;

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
    role: first.role,
    id: `${gatePlace(ticket)}#${first.role}`,
    ...agentLook({ tool: first.tool, lockWait: first.lockWait, state }, { paused }),
  });
}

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

function holderText(holder) {
  if (!holder) {
    return null;
  }
  const who = holder.ticket ? `#${holder.ticket}` : 'a command';
  const what = holder.testing ? 'testing' : holder.role;
  return what ? `${who} (${what})` : who;
}

function lockFoot({ holder, queue = [] }) {
  const ahead = [holderText(holder), ...queue.map((n) => (n ? `#${n}` : 'a command'))].filter(Boolean);
  const text = ahead.join(' · ');
  const words = ahead.length > 0 ? [h('b', {}, 'behind'), ` ${text}`] : ['next in the queue'];
  return h('div', { class: 'node-foot lock-foot' }, h('span', { class: 'cut', title: `behind ${text}` }, ...words));
}

function gateFoot({ cmd, eta }) {
  const left = etaText(eta);
  const words = [h('b', {}, 'runner'), ' ', h('code', {}, cmd), ...(left ? [` · ${left}`] : [])];
  return h('div', { class: 'node-foot gate-foot' }, h('span', { class: 'cut', title: cmd }, ...words));
}

export function phaseBar(pipeline, segments) {
  const cells = segments.map((segment) => h('i', { class: segment }));
  const shares = phasesOf(pipeline).map(({ kind }) => `${SHARES[kind] ?? 1}fr`);
  const columns = `grid-template-columns:${shares.join(' ')}`;
  return h('span', { class: 'progress', 'data-parts': true, 'aria-hidden': 'true', style: columns }, ...cells);
}

export const placeLinks = (ticket, look) =>
  (look === 'done' ? [] : (ticket.places ?? [])).map(({ part, area }) => ({
    name: `${part} › ${area}`,
    href: `#codebase/${encodeURIComponent(part)}/${encodeURIComponent(area)}`,
  }));

function placeLine(places) {
  const cells = places.map(({ name }) => h('span', { class: 'cut', title: name }, name));
  return cells.length > 0 ? h('span', { class: 'node-places' }, ...cells) : null;
}

function proofCoin(coin, at) {
  if (!coin) {
    return [];
  }
  coin.setAttribute('role', 'button');
  coin.setAttribute('tabindex', '0');
  const show = (event) => {
    event.preventDefault();
    event.stopPropagation();
    location.hash = demoHref(at);
  };
  coin.addEventListener('click', show);
  coin.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      show(event);
    }
  });
  return [coin];
}

export function ticketNode(ticket, { feature, model, selected }) {
  const look = lookOf(ticket, feature.tickets);
  const halt = haltOf(ticket, model);
  const agents = halt ? [] : agentsOf(ticket, model);
  const pipeline = pipelineOf(ticket, model);
  const models = modelsOf(model, ticket.run ?? `p${feature.n}`);
  const { segments, line } = phaseOf({ ...ticket, pipeline }, Date.now(), halt);
  const title = ticket.title ?? '';
  const bar = started(ticket, look) ? phaseBar(pipeline, segments) : null;
  const coin = proofCoin(coinOf(ticket, look, feature.tickets), {
    parent: feature.n,
    milestone: `human-${ticket.n}`,
  });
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
