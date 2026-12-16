import { branchBox, branchesOf } from './branches.mjs';
import { sourcePending } from '../../shell/pending.mjs';
import { openChat } from './chat.mjs';
import { h } from '../../shell/dom.mjs';
import { ladderRail } from './ladder-rail.mjs';
import { orchPanel } from './orch-tab.mjs';
import { modelsOf, providerTag } from '../../shell/provider-mark.mjs';
import { pips, stateMark, tierName } from '../../shell/marks.mjs';
import { agentsOf, isHuman, lookOf, placeLinks } from '../feature/node.mjs';
import { demoBadge, humanProof, openProof } from '../inbox/proof-viewer.mjs';
import { pipelineOf } from '../../../agents/webui-stages.mjs';
import { ask, ticketActions } from './ticket-actions.mjs';
import { chosenTab, ticketTabs, uiTabOf } from './ticket-tabs.mjs';

const MINUTE = 60e3;

const STATE_NAMES = {
  blocked: 'Blocked',
  held: 'Held',
  ready: 'Ready',
  progress: 'In progress',
  review: 'In review',
  done: 'Done',
  needs: 'Needs you',
  stopped: 'Stopped',
};

const STATE_TONES = { progress: 'blue', review: 'purple', done: 'green', needs: 'amber', stopped: 'red' };

function attemptList(ticket, model) {
  const { attempts = [] } = ticket;
  const name = (id) => model.providers?.find((p) => p.id === id)?.displayName ?? id;
  const rows = attempts.map(({ provider, from, at, why }, i) => {
    const switched = at
      ? h('small', {}, `Switched from ${name(from)} at ${new Date(at).toLocaleString()}: ${why}`)
      : null;
    return h('li', { 'data-provider': provider }, `Attempt ${i + 1}: ${name(provider)}`, switched);
  });
  return rows.length > 0 ? h('ul', { class: 'insp-attempts' }, ...rows) : null;
}

function placeList(ticket, look) {
  const rows = placeLinks(ticket, look).map(({ name, href }) => h('li', {}, h('a', { href }, name)));
  return rows.length > 0 ? h('ul', { class: 'insp-places', 'aria-label': 'Places' }, ...rows) : null;
}

function closeButton(feature, nav) {
  const close = h('button', { type: 'button', class: 'ghost', 'data-act': 'close', title: 'Close (Esc)' }, '✕');
  close.setAttribute('aria-label', 'Close');
  close.addEventListener('click', () => nav.go(nav.view === 'map' ? '#map' : `#feature/${feature}`));
  return close;
}

function proofLine(ticket, parent, model) {
  if (!isHuman(ticket)) {
    return null;
  }
  const at = humanProof(model, parent, ticket.n);
  const see = h('button', { type: 'button', 'data-act': 'See proof' }, 'See proof');
  see.addEventListener('click', () => void openProof(at));
  return h('div', { class: 'insp-line' }, see, demoBadge(at.demo));
}

function headOf(ticket, { feature, model, nav }) {
  const look = lookOf(ticket, feature.tickets);
  const { n, title, planned, round, costUsd } = ticket;
  const repo = model.webui?.repo;
  const close = closeButton(feature.n, nav);
  const link = repo
    ? h(
        'a',
        {
          class: 'github',
          href: `https://github.com/${repo}/issues/${n}`,
          target: '_blank',
          rel: 'noreferrer',
        },
        'GitHub ↗',
      )
    : null;
  const numbers = [`$${(costUsd ?? 0).toFixed(2)}`, planned ? `planned ${tierName(planned)}` : null].filter(Boolean);
  const state = h(
    'span',
    { class: 'chip insp-state', 'data-state': look, 'data-tone': STATE_TONES[look] },
    stateMark(look),
    STATE_NAMES[look],
  );
  const gap = h('span', { class: 'grow' });
  const top = h('div', { class: 'insp-line' }, state, h('code', {}, `#${n}`), gap, link, close);
  const count = h('span', {}, `Round ${round ?? 0}`);
  const rest = h('span', {}, `· ${numbers.join(' · ')}`);
  const run = model.runs?.find((r) => r.key === ticket.run);
  const tag = providerTag(run?.provider);
  const totals = h('div', { class: 'insp-line insp-numbers' }, count, pips(ticket.history), rest, tag);
  const actions = ticketActions(ticket, { model, post: nav.post });
  const heading = h('h2', {}, title ?? '');
  return h(
    'header',
    { class: 'insp-head' },
    top,
    heading,
    ladderRail(ticket, modelsOf(model, ticket.run ?? `p${feature.n}`)),
    totals,
    placeList(ticket, look),
    attemptList(ticket, model),
    proofLine(ticket, feature.n, model),
    actions,
  );
}

function branchesFor(branches, { model, nav, key }) {
  const clean = (name) => {
    const submit = () => nav.post('/action', { key, action: 'gc', args: { only: name } });
    const text = h('p', {}, 'It removes the stale worktree and its ticket branch.');
    ask(`Clean up ${name}?`, [text], { label: 'Clean up', submit });
  };
  const staleRead = !sourcePending('stale', model);
  return branchBox(branches, { root: model.webui?.root ?? '', clean, staleRead });
}

export function showTicket(ticket, { feature, model, nav }) {
  const aside = nav.inspector;
  if (aside.querySelector(':scope > .chat')) {
    return;
  }
  const live = agentsOf(ticket, model);
  const run = model.runs?.find((r) => r.key === ticket.run);
  const decisions = (model.decisions ?? []).filter((d) => d.ticket === ticket.n);
  const minute = live.length > 0 ? Math.floor(Date.now() / MINUTE) : 0;
  const look = lookOf(ticket, feature.tickets);
  const branches = branchesOf(ticket.n, model);
  const key = ticket.run ?? `p${feature.n}`;
  const shown = [branches, chosenTab(), uiTabOf(key, ticket.n)];
  const seen = JSON.stringify([
    ticket,
    look,
    live,
    run?.live,
    run?.provider,
    decisions,
    model.webui?.repo,
    model.provider,
    minute,
    shown,
    humanProof(model, feature.n, ticket.n),
  ]);
  const old = aside.querySelector(':scope > .ticket');
  aside.hidden = false;
  const orch = chosenTab() === 'Orchestrator' ? orchPanel(feature.n, model, nav.post, nav) : null;
  if (old?.dataset.seen === seen || old?.querySelector('details[open]')) {
    return;
  }
  const focus = old?.contains(document.activeElement) ? document.activeElement.dataset.act : null;
  const head = headOf(ticket, { feature, model, nav });
  const box = branchesFor(branches, { model, nav, key });
  if (box) {
    head.append(box);
  }
  const pipeline = pipelineOf(ticket, model);
  const at = {
    key,
    live,
    pipeline,
    root: model.webui?.root ?? '',
    feature: feature.n,
    redraw: nav.redraw,
    post: nav.post,
    orch: () => orch ?? orchPanel(feature.n, model, nav.post, nav),
    models: modelsOf(model, key),
  };
  const el = h('div', { class: 'ticket', 'data-n': ticket.n, 'data-seen': seen }, head, ...ticketTabs(ticket, at));
  aside.replaceChildren(el);
  if (focus) {
    el.querySelector(`[data-act="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  }
}

function chatButton(parent, model, nav) {
  if (!model.features?.some((f) => f.n === parent)) {
    return null;
  }
  const el = h('button', { type: 'button', class: 'ghost' }, 'Chat');
  el.addEventListener('click', () => openChat(nav, parent));
  return el;
}

export function showOrchestrator(parent, { model, nav }) {
  const aside = nav.inspector;
  if (aside.querySelector(':scope > .chat')) {
    return;
  }
  aside.hidden = false;
  const panel = orchPanel(parent, model, nav.post, nav);
  if (aside.querySelector(':scope > .orch')?.dataset.n === String(parent)) {
    return;
  }
  const head = h(
    'header',
    { class: 'insp-head' },
    h(
      'div',
      { class: 'insp-line' },
      h('h2', {}, `Orchestrator of #${parent}`),
      h('span', { class: 'grow' }),
      chatButton(parent, model, nav),
      closeButton(parent, nav),
    ),
  );
  const tab = h('button', { type: 'button', role: 'tab', 'aria-selected': 'true' }, `Orchestrator #${parent}`);
  const bar = h('div', { class: 'tabs', role: 'tablist' }, tab);
  aside.replaceChildren(
    h('div', { class: 'orch', 'data-n': parent }, h('div', { class: 'orch-top' }, head, bar), panel),
  );
}
