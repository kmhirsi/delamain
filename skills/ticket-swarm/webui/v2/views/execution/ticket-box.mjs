import { h } from '../../shell/dom.mjs';
import { answerPath } from '../../shell/answer-path.mjs';
import { foldOf } from '../../shell/canvas-kit.mjs';
import { orb, stateMark, tierBadge, tierName } from '../../shell/marks.mjs';
import { agentLook } from '../../shell/orb-act.mjs';
import { sourcePending } from '../../shell/pending.mjs';
import { modelsOf, providerTag } from '../../shell/provider-mark.mjs';
import { issueUrl } from '../../shell/router.mjs';
import { strand } from '../../shell/strand.mjs';
import { pipelineOf } from '../../../agents/webui-stages.mjs';
import { haltOf, isHuman, placeLinks } from '../feature/node.mjs';
import { roleName, ticketTeam } from '../feature/ticket-team.mjs';
import { branchBox, branchesOf, mergeTreeOf } from '../inspector/branches.mjs';
import { gatePanel, updateGatePanel } from '../inspector/gate-panel.mjs';
import { ask, debugDialog, jobsDialog, providerModels } from '../inspector/ticket-actions.mjs';
import {
  briefRows,
  changeRows,
  detailOf,
  filesOf,
  metOf,
  transcriptRows,
  uiCheckRows,
} from '../inspector/ticket-folds.mjs';
import { doingOf, reasonOf } from './card.mjs';
import { answerHash, hashOf, since } from './facts.mjs';
import { feedEl } from './feed.mjs';
import { humanParts, humanSay } from './human-box.mjs';
import { boxHead, menuOf, outLink, press, whyEl } from './parts.mjs';
import { roundRows, roundsOf } from './rounds.mjs';

const ONWARD = /^Retry on /u;
const WORDS = { Retry: 'Try again', 'Ask for a split': 'Split it' };
const MINUTE = 60e3;
const folds = { part: null, of: null, touched: 0 };

const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
const usd = (cost) => `$${(cost ?? 0).toFixed(2)}`;

const keyOf = (ticket, feature) => ticket.run ?? `p${feature.n}`;

function sayOf(ticket, { model, looks, kinds }) {
  const kind = kinds.get(ticket.n);
  if (isHuman(ticket)) {
    return humanSay(ticket, kind);
  }
  const { round = 0 } = ticket;
  if (kind === 'run') {
    return `${doingOf(ticket, model)}${round > 1 ? `, round ${round}` : ''}`;
  }
  if (kind === 'done') {
    return round > 0 ? `Landed in ${plural(round, 'round')} for ${usd(ticket.costUsd)}` : 'Landed';
  }
  if (looks.get(ticket.n) === 'stopped') {
    return `Stopped after ${plural(round, 'round')}`;
  }
  return kind === 'need' ? 'Needs you' : '';
}

function ticketMenu(ticket, context, { post }) {
  const { model } = context;
  const run = model.runs?.find((r) => r.key === ticket.run);
  const act = (action, args) => post('/action', { key: ticket.run, action, args });
  const ended = ['done', 'closed'].includes(ticket.phase);
  const busy = run?.live && ['running', 'resume'].includes(ticket.phase);
  const models = providerModels(run?.provider ? { provider: run.provider } : model);
  const cpus = run?.tests?.cpus ?? model.run?.tests?.cpus ?? 1;
  const own = ticket.run && !ended && !isHuman(ticket);
  return menuOf(
    [
      outLink('external', 'Open on GitHub', issueUrl(model.webui?.repo, ticket.n)),
      own && !busy
        ? press('Debug with one agent…', { mark: 'terminal', click: () => debugDialog(ticket.n, act, models) })
        : null,
      own ? press('Test files at once…', { mark: 'gauge', click: () => jobsDialog(ticket, cpus, act) }) : null,
    ],
    { kind: 'ex-more' },
  );
}

const sendAnswer = (action, post) => post(answerPath(action), action);

function answerEl({ label, action }, { post, main = false }) {
  const words = WORDS[label] ?? label.replace(ONWARD, 'On ');
  if (action.page) {
    return h('a', { class: main ? 'button primary' : 'button', href: `#${action.page}` }, words);
  }
  return action.url
    ? outLink('external', words, action.url)
    : press(words, { main, click: () => sendAnswer(action, post) });
}

function answersOf(item, post) {
  const onward = item.answers.filter(({ label }) => ONWARD.test(label));
  const rest = item.answers.filter((answer) => !onward.includes(answer));
  return h(
    'div',
    { class: 'ex-acts' },
    ...rest.map((answer, i) => answerEl(answer, { post, main: i === 0 })),
    menuOf(
      onward.map((answer) => answerEl(answer, { post })),
      { words: 'On another tier', title: 'Try again on another tier' },
    ),
    item.kind === 'question' ? h('a', { class: 'button', href: answerHash(item.id) }, 'Answer in words') : null,
  );
}

function needPart(ticket, { model, looks }, { post }) {
  const look = looks.get(ticket.n);
  const items = (model.inbox ?? []).filter((i) => i.ticket === ticket.n && i.answers?.length > 0);
  const tone = look === 'stopped' ? 'red' : 'amber';
  const words = items.length > 0 ? items.map((i) => reasonOf(ticket, i.detail ?? i.reason)) : [reasonOf(ticket)];
  const retry = {
    id: 'retry',
    kind: 'stop',
    answers: [
      { label: 'Retry', action: { key: ticket.run, action: 'retry', args: { n: ticket.n } } },
      { label: 'Ask for a split', action: { key: ticket.run, action: 'split', args: { n: ticket.n } } },
    ],
  };
  const due = items.length > 0 ? items : [look === 'stopped' && ticket.run ? retry : null].filter(Boolean);
  return {
    id: 'need',
    seen: [look, words, due.map((i) => [i.id, i.answers.map((a) => a.label)])],
    draw: () => [
      ...words.map((text) => whyEl(stateMark(look), tone, text)),
      ...due.map((item) => answersOf(item, post)),
    ],
  };
}

function teamPart(ticket, context) {
  const { model, kinds, agents } = context;
  const own = agents(ticket);
  const done = kinds.get(ticket.n) === 'done';
  const pipeline = pipelineOf(ticket, model);
  const { tree, backs } = ticketTeam(ticket, { agents: own, pipeline, done });
  return {
    id: 'team',
    seen: [
      ticket.step,
      ticket.round,
      done,
      Math.floor(Date.now() / MINUTE),
      ticket.gate?.pct,
      own.map((a) => [a.role, a.model, a.tool]),
    ],
    draw: () => [h('div', { class: 'ex-team' }, strand(tree, { id: `box${ticket.n}`, size: 'm', w: 350, backs }))],
  };
}

function liveEl(agent, ticket, { crowd, models }) {
  const { key, role, model } = agent;
  const face = orb({ model, models, role, size: 20, id: `box#${ticket.n}#${role}`, ...agentLook(agent) });
  return h(
    'section',
    { class: 'ex-live' },
    crowd ? h('h3', {}, face, roleName(role), h('small', {}, since(ticket.stepAt))) : null,
    feedEl({ key: key ?? ticket.run, n: ticket.n, role }, crowd ? 4 : 6),
  );
}

function liveParts(ticket, context) {
  const { model, agents } = context;
  const halt = haltOf(ticket, model);
  if (halt) {
    return [{ id: 'halt', seen: halt, draw: () => [whyEl(stateMark('waiting'), 'grey', halt)] }];
  }
  const own = agents(ticket);
  const models = modelsOf(model, ticket.run);
  const gate =
    ticket.gate || ticket.lockWait
      ? [
          {
            id: 'gate',
            seen: ticket.round,
            draw: () => [gatePanel(ticket)],
            update: (box) => updateGatePanel(box.querySelector('.gate-panel'), ticket),
          },
        ]
      : [];
  const live = own.map((agent) => ({
    id: `live-${agent.role}`,
    seen: [ticket.round, own.length, agent.model],
    draw: () => [liveEl(agent, ticket, { crowd: own.length > 1, models })],
  }));
  return [...gate, ...live];
}

function waitsPart(ticket, { feature, looks, kinds, model }) {
  const waits = (ticket.blockedBy ?? []).filter((n) => looks.has(n) && looks.get(n) !== 'done');
  if (waits.length === 0) {
    return [];
  }
  const rows = waits.map((n) => {
    const other = feature.tickets.find((t) => t.n === n);
    const running = kinds.get(n) === 'run' && !isHuman(other);
    return { n, title: other.title, look: looks.get(n), now: running ? doingOf(other, model) : '' };
  });
  return [
    {
      id: 'waits',
      seen: rows,
      draw: () => [
        h(
          'div',
          { class: 'ex-waits' },
          h('span', {}, rows.length > 1 ? 'Starts when these land' : 'Starts when this lands'),
          ...rows.map(({ n, title, look, now }) =>
            h(
              'a',
              { href: hashOf(feature, { sel: n }) },
              stateMark(look),
              h('span', { class: 'cut' }, title),
              h('small', {}, now),
            ),
          ),
        ),
      ],
    },
  ];
}

function branchRows(ticket, { feature, model }, post) {
  const key = keyOf(ticket, feature);
  const clean = (name) =>
    ask(`Clean up ${name}?`, [h('p', {}, 'It removes the stale worktree and its ticket branch.')], {
      label: 'Clean up',
      submit: () => post('/action', { key, action: 'gc', args: { only: name } }),
    });
  return branchBox(branchesOf(ticket.n, model), {
    root: model.webui?.root ?? '',
    clean,
    staleRead: !sourcePending('stale', model),
  });
}

function placesEl(ticket, look) {
  const links = placeLinks(ticket, look).map(({ name, href }) => h('a', { href }, name));
  return links.length > 0 ? h('p', { class: 'links' }, ...links) : null;
}

function foldParts(ticket, context, { post, redraw }) {
  const { feature, model, kinds, looks } = context;
  const kind = kinds.get(ticket.n);
  const key = keyOf(ticket, feature);
  if (folds.of !== `${key}/${ticket.n}`) {
    Object.assign(folds, { of: `${key}/${ticket.n}`, part: { wait: 'brief', need: null }[kind] ?? 'rounds' });
  }
  const again = () => {
    folds.touched += 1;
    redraw();
  };
  const at = {
    id: `${key}/${ticket.n}`,
    key,
    n: ticket.n,
    root: model.webui?.root ?? '',
    feature: feature.n,
    done: kind === 'done',
    models: modelsOf(model, key),
    post,
    again,
  };
  const live = context.agents(ticket).length;
  const detail = detailOf(at, JSON.stringify([ticket.phase, ticket.step, ticket.round, ticket.commit, live]));
  const read = detail && !detail.error;
  const fold = (id, seen, draw) => ({ id, seen: [folds.of, seen], draw: () => [draw()] });
  const rounds = roundsOf(ticket);
  const files = read ? filesOf(detail.diff.text) : [];
  const sum = (name) => files.reduce((total, file) => total + file[name], 0);
  const branches = branchesOf(ticket.n, model);
  const ui = read ? detail.uiTab : null;
  const met = read ? metOf(detail, at.done) : { all: 0 };
  return [
    fold('rounds', [rounds.length, ticket.optimizer, ticket.attempts, ticket.waited], () =>
      foldOf(
        folds,
        { id: 'rounds', mark: 'stories', title: kind === 'run' ? 'Rounds before' : 'Rounds', count: rounds.length },
        ...roundRows(ticket, { models: at.models, post, providers: model.providers }),
      ),
    ),
    fold('brief', [folds.touched, Boolean(detail), kind], () =>
      foldOf(
        folds,
        { id: 'brief', mark: 'file', title: 'Brief', count: met.all > 0 ? `${met.met} of ${met.all} met` : '' },
        h(
          'div',
          { class: 'ex-brief' },
          ...(read ? briefRows(detail, at).filter(Boolean) : [detail?.error ?? 'Loading']),
        ),
      ),
    ),
    fold('changes', [folds.touched, branches, ticket.places, looks.get(ticket.n)], () =>
      foldOf(
        folds,
        {
          id: 'changes',
          mark: 'changes',
          title: 'Changes',
          count: files.length > 0 ? `+${sum('added')} −${sum('removed')}` : '',
        },
        placesEl(ticket, looks.get(ticket.n)),
        ...(read ? changeRows(detail, { root: at.root, tree: mergeTreeOf(ticket.n, model) }) : []),
        branchRows(ticket, context, post),
      ),
    ),
    ui?.mockup
      ? fold('ui', [folds.touched], () =>
          foldOf(
            folds,
            {
              id: 'ui',
              mark: 'image',
              title: 'UI check',
              count: ui.failed > 0 ? `${ui.failed} failed` : '',
              tone: ui.failed > 0 ? 'red' : null,
            },
            ...uiCheckRows(at),
          ),
        )
      : null,
    fold('streams', [folds.touched], () =>
      foldOf(
        folds,
        { id: 'streams', mark: 'terminal', title: 'Transcripts', count: read ? detail.transcripts.length : '' },
        ...(read ? transcriptRows(detail, at) : []),
      ),
    ),
  ].filter(Boolean);
}

function footPart(ticket, { model, kinds }) {
  const tier = ticket.tier ?? ticket.history?.at(-1)?.tier;
  const run = model.runs?.find((r) => r.key === ticket.run);
  const wait = kinds.get(ticket.n) === 'wait';
  return {
    id: 'foot',
    seen: [tier, ticket.planned, ticket.costUsd, run?.provider, wait],
    draw: () => [
      h(
        'footer',
        { class: 'ex-box-foot' },
        tierBadge(tier, ticket.planned, { models: modelsOf(model, ticket.run) }),
        providerTag(run?.provider),
        h('span', {}, wait ? `planned ${tierName(ticket.planned)}` : usd(ticket.costUsd)),
      ),
    ],
  };
}

export function ticketParts(ticket, context, tools) {
  const { feature, kinds, looks, model } = context;
  const kind = kinds.get(ticket.n);
  const say = sayOf(ticket, context);
  const head = {
    id: 'head',
    seen: [ticket.n, ticket.title, say, ticket.phase, ticket.run, ticket.testJobs, model.webui?.repo],
    draw: () => [
      boxHead(feature, { title: ticket.title ?? '', n: ticket.n, say, menu: ticketMenu(ticket, context, tools) }),
    ],
  };
  if (isHuman(ticket)) {
    return [
      head,
      ...humanParts(ticket, context, tools),
      ...waitsPart(ticket, context),
      ...foldParts(ticket, context, tools).filter((p) => p.id === 'brief'),
    ];
  }
  const ran = ticket.history?.length > 0;
  return [
    head,
    ...(kind === 'need' ? [needPart(ticket, context, tools)] : []),
    ...(kind === 'run' || ran || looks.get(ticket.n) === 'stopped' ? [teamPart(ticket, context)] : []),
    ...(kind === 'run' ? liveParts(ticket, context) : []),
    ...(kind === 'wait' ? waitsPart(ticket, context) : []),
    ...foldParts(ticket, context, tools),
    footPart(ticket, context),
  ];
}
