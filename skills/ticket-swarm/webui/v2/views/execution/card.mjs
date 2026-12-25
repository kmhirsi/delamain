import { h, icon } from '../../shell/dom.mjs';
import { stateMark, tierBadge } from '../../shell/marks.mjs';
import { modelsOf } from '../../shell/provider-mark.mjs';
import { placeText } from '../../shell/status.mjs';
import { strand } from '../../shell/strand.mjs';
import { pipelineOf } from '../../../agents/webui-stages.mjs';
import { haltOf, isHuman, stagePlace } from '../feature/node.mjs';
import { ticketTeam } from '../feature/ticket-team.mjs';
import { hashOf, since } from './facts.mjs';
import { checksOf, humanTeam, landingTeam } from './teams.mjs';

const LANDED_MS = 1400;
const MINUTE = 60e3;
const STRAND = { size: 's', w: 262, h: 46 };
const DOING = { work: 'Building', merge: 'Merging', gates: 'Testing', review: 'In review', land: 'Landing' };
const TOOLS = {
  Edit: 'Editing',
  MultiEdit: 'Editing',
  Write: 'Writing',
  Read: 'Reading',
  Grep: 'Searching',
  Glob: 'Searching',
};
const SHELLS = new Set(['Bash', 'PowerShell']);
const INTO = /^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*/u;

const baseOf = (file) =>
  String(file ?? '')
    .split(/[\\/]/u)
    .at(-1);

export function doingOf(ticket, model) {
  const { phases, at } = stagePlace({ ...ticket, pipeline: pipelineOf(ticket, model) });
  return DOING[phases[at].kind];
}

export function toolText(tool) {
  const { name, target } = tool ?? {};
  if (!name) {
    return 'Starting';
  }
  if (SHELLS.has(name)) {
    const command = String(target ?? '').replace(INTO, '');
    return !command || /^cd\s/u.test(command) ? 'Running a command' : `Running ${command}`;
  }
  if (!TOOLS[name]) {
    return `${name} ${target ?? ''}`.trim();
  }
  const base = baseOf(target);
  return base.includes('.') ? `${TOOLS[name]} ${base}` : TOOLS[name];
}

function actOf(ticket, agents) {
  const { gate, lockWait, step } = ticket;
  if (lockWait && !gate) {
    return Number.isInteger(lockWait.ahead) ? `Waits, ${placeText(lockWait.ahead)} in line` : 'Waits in line';
  }
  if (step === 'gates' && Number.isFinite(gate?.pct)) {
    return `${Math.round(gate.pct)}% of the tests`;
  }
  return agents.length > 0 ? toolText(agents[0].tool) : '';
}

const say = (word, act, ...ends) =>
  h(
    'span',
    { class: 'ex-say' },
    h('b', {}, word),
    h('span', { class: 'ex-act' }, act),
    ...ends.filter(Boolean).map((end) => h('small', {}, end)),
  );

const nameEl = (words) => h('span', { class: 'ex-name' }, words ?? '');

const ENDED = /^(?:STOP|NEED) (?:exhausted|blocked)\b[^:]*:?\s*/u;
const PREFIX = /^(?:STOP|NEED)\s+(?:(?:critical|permission):\s*)?/u;

export function reasonOf(ticket, words = ticket.reason) {
  const text = String(words ?? '');
  const found = ticket.history?.findLast((round) => round.findings?.length > 0)?.findings[0].text;
  const ended = !text || ENDED.test(text) || ['exhausted', 'blocked'].includes(ticket.phase);
  const plain = (ended && found) || text.replace(ENDED, '').replace(PREFIX, '');
  return plain ? plain.replace(/^./u, (first) => first.toUpperCase()) : 'It waits for you';
}

const VERDICTS = {
  pass: 'The demo is ready to look at',
  blocked: 'The demo could not run',
  gaps: 'The demo found gaps',
};

export const turnOf = ({ demo }) => VERDICTS[demo?.state] ?? 'It waits for you';

function haltWords(halt) {
  const { word, why } = /^(?:(?<word>paused|stopping): )?(?<why>.*)$/u.exec(halt).groups;
  return [word === 'stopping' ? 'Stopping' : 'Paused', why];
}

function runBody(ticket, context) {
  const { model, agents } = context;
  if (isHuman(ticket)) {
    const { tree } = humanTeam(ticket);
    const { note, since: from } = ticket.demo;
    return [
      nameEl(ticket.title),
      strand(tree, { id: `t${ticket.n}`, ...STRAND }),
      say('Demo', note ?? 'Shows what was built', since(from)),
    ];
  }
  const own = agents(ticket);
  const pipeline = pipelineOf(ticket, model);
  const { tree } = ticketTeam(ticket, { agents: own, pipeline });
  const halt = haltOf(ticket, model);
  const round = ticket.round > 1 ? `Round ${ticket.round}` : null;
  return [
    nameEl(ticket.title),
    strand(tree, { id: `t${ticket.n}`, ...STRAND }),
    halt
      ? say(...haltWords(halt), round)
      : say(doingOf(ticket, model), actOf(ticket, own), round, since(ticket.stepAt)),
  ];
}

const BODIES = {
  done: (ticket) => [stateMark('done'), nameEl(ticket.title)],
  run: runBody,
  wait: (ticket, { model, feature }) => {
    const soon = ticket.demo?.state === 'soon';
    const who = isHuman(ticket)
      ? h('span', { class: 'ex-you' }, icon('eye'), soon ? 'After the demo' : 'You')
      : tierBadge(ticket.tier, ticket.planned, { mini: true, models: modelsOf(model, ticket.run ?? `p${feature.n}`) });
    return [nameEl(ticket.title), h('span', { class: 'ex-foot' }, h('code', {}, `#${ticket.n}`), who)];
  },
  need: (ticket, { looks }) => {
    const look = looks.get(ticket.n);
    const human = isHuman(ticket);
    const word = human ? 'Your turn' : ({ stopped: 'Stopped' }[look] ?? 'Needs you');
    return [
      h('span', { class: 'ex-top' }, human ? icon('eye') : stateMark(look), nameEl(ticket.title)),
      say(word, human ? turnOf(ticket) : reasonOf(ticket)),
    ];
  },
};

const seenOf = (ticket, context, look) => {
  const { model } = context;
  const minute = Math.floor(Date.now() / MINUTE);
  const own = context.agents(ticket);
  const { n, title, round, step, stepAt, tier, planned, demo, reason, gate, lockWait } = ticket;
  const run = model.runs?.find((r) => r.key === ticket.run);
  return JSON.stringify([
    [n, title, round, step, stepAt, tier, planned, demo, reason, lockWait?.ahead],
    [look, Math.round(gate?.pct ?? 0), ticket.history?.length, minute, run?.pause, run?.died],
    own.map((a) => [a.role, a.model, a.tool]),
  ]);
};

function landRing(card, was, look) {
  if (was && was !== 'done' && look === 'done') {
    card.classList.add('ex-landed');
    setTimeout(() => card.classList.remove('ex-landed'), LANDED_MS);
  }
}

const openWords = (kind) => ({ done: 'done', run: 'running', wait: 'waiting', need: 'needs you' })[kind];

export function drawCard(card, ticket, context, { mode, selected }) {
  const { feature, looks, kinds } = context;
  const look = looks.get(ticket.n);
  const kind = kinds.get(ticket.n);
  landRing(card, card.dataset.look, look);
  const inside = mode === 'in';
  const on = inside && selected === ticket.n;
  const ready = (ticket.openBlockers ?? []).length === 0;
  Object.assign(card.dataset, { look, kind, at: mode, ready: String(ready) });
  if (on) {
    card.setAttribute('aria-current', 'true');
  } else {
    card.removeAttribute('aria-current');
  }
  if (!inside) {
    card.removeAttribute('href');
    if (card.dataset.seen) {
      delete card.dataset.seen;
      card.replaceChildren();
    }
    return;
  }
  card.setAttribute('href', hashOf(feature, { sel: on ? null : ticket.n }));
  const seen = seenOf(ticket, context, look);
  if (card.dataset.seen !== seen) {
    const fresh = card.dataset.shape !== `${kind}${look}`;
    card.dataset.seen = seen;
    card.dataset.shape = `${kind}${look}`;
    card.title = `#${ticket.n} ${ticket.title ?? ''}`;
    card.setAttribute('aria-label', `#${ticket.n}, ${ticket.title ?? ''}, ${openWords(kind)}`);
    card.classList.toggle('ex-fresh', fresh);
    card.replaceChildren(...BODIES[kind](ticket, context));
  }
}

const STEP_WORDS = { catchup: 'Catching up', tests: 'Testing', ci: 'Proving' };

function landLine(landing) {
  if (landing.state === 'fixing') {
    return ['Fixing', (landing.fixes ?? []).map((n) => `#${n}`).join(' ')];
  }
  if (landing.step !== 'ci') {
    return [STEP_WORDS[landing.step] ?? 'Landing', landing.waiting ?? ''];
  }
  const { all, passed } = checksOf(landing);
  const demo = landing.demo?.state === 'done' ? 'the demo is done' : 'the demo records';
  return ['Proving', `CI ${passed} of ${all}, ${landing.demo ? demo : 'no demo yet'}`];
}

function landBody(context) {
  const { feature, phase } = context;
  const { landing } = feature;
  const catchUp = context.info.catchUp ?? {};
  const { tree } = landingTeam(landing, { merger: catchUp.agent, gate: catchUp.gate });
  const words =
    {
      ready: ['Ready', 'Look at the review and merge'],
      merged: ['Merged', ''],
      held: ['Stopped', landing.reason ?? ''],
      died: ['Stopped', 'Nothing prepares the review any more'],
    }[phase] ?? landLine(landing);
  return [
    nameEl(phase === 'ready' ? 'Ready for you' : 'Landing'),
    strand(tree, { id: `land${feature.n}`, ...STRAND }),
    say(...words, ['run', 'fixing'].includes(phase) ? since(landing.since) : null),
  ];
}

const LAND_KIND = { ready: 'ready', merged: 'done', held: 'need', died: 'need', run: 'run', fixing: 'run' };

export function drawLand(el, context, { mode, selected }) {
  const { feature, phase, dropped } = context;
  const inside = mode === 'in';
  const on = inside && selected === 'land';
  Object.assign(el.dataset, { kind: LAND_KIND[phase] ?? 'wait', at: mode, big: String(inside && Boolean(phase)) });
  if (on) {
    el.setAttribute('aria-current', 'true');
  } else {
    el.removeAttribute('aria-current');
  }
  if (!inside) {
    el.removeAttribute('href');
    delete el.dataset.seen;
    el.replaceChildren();
    return;
  }
  el.setAttribute('href', hashOf(feature, { sel: on ? null : 'land' }));
  el.setAttribute('aria-label', 'Landing');
  const seen = JSON.stringify([phase, dropped, feature.landing, Math.floor(Date.now() / MINUTE)]);
  if (el.dataset.seen !== seen) {
    el.dataset.seen = seen;
    el.replaceChildren(...(phase ? landBody(context) : [h('span', {}, 'Landing')]));
  }
}
