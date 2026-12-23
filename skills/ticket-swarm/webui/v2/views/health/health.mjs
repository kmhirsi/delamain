import { renderDocs } from './docs.mjs';
import { h, icon, s } from '../../shell/dom.mjs';
import { fixLine, needsValue } from '../../../server/webui-fix.mjs';
import { isBusy, labelOf, pendingAction, settleAction } from './health-actions.mjs';
import { pendingNote, sourcePending } from '../../shell/pending.mjs';
import { healthSentence, providerNameOf } from '../../shell/status.mjs';
import { ask } from '../inspector/ticket-actions.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { healthContext, healthDocsContext } from './health-context.mjs';
import { branchName, branchQuery, viewedBranch } from '../../shell/branch-menu.mjs';

const GROUPS = {
  context: 'Agent context',
  search: 'Code search',
  standards: 'Standards on main',
  tracker: 'Tracker and board',
  runtime: 'Swarm runtime',
  custom: 'Custom checks',
};
const STATUS = {
  pass: { word: 'Pass', icon: 'pass', tone: 'green' },
  warn: { word: 'Warning', icon: 'need', tone: 'amber' },
  fail: { word: 'Fail', icon: 'died', tone: 'red' },
  skip: { word: 'Skipped', icon: 'skip', tone: 'grey' },
  pending: { word: 'Pending', icon: 'skip', tone: 'grey' },
  unknown: { word: 'Unknown', icon: 'need', tone: 'grey' },
};

const COUNTED = new Set(['pass', 'warn', 'fail']);

const CARD_ROWS = [
  ['agent-cli', 'CLI and sign-in'],
  ['agent-definitions', 'Agents loaded'],
  ['webui-skills', 'Skills loaded'],
  ['plan-usage', 'Plan usage'],
];

const DOC_PAGES = {
  'claude-md': 'rules',
  'map-doc': 'map',
  glossary: 'glossary',
  adr: 'adr',
  'coding-standards-doc': 'standards',
};

const state = { nav: null, busy: new Set(), branch: { at: null, health: null, error: null }, viewed: null };

function readBranch(viewed) {
  const at = `${viewed.query}@${viewed.sha}`;
  if (viewed.checkedOut || state.branch.at === at) {
    return;
  }
  state.branch = { at, health: null, error: null };
  fetch(`/health${branchQuery(viewed)}`)
    .then(async (response) => {
      const body = await response.json();
      if (!response.ok) {
        throw new Error(body.error);
      }
      return body.health;
    })
    .then(
      (health) => Object.assign(state.branch.at === at ? state.branch : {}, { health }),
      (error) => Object.assign(state.branch.at === at ? state.branch : {}, { error: failureOf(error) }),
    )
    .finally(() => state.nav?.redraw?.());
}

const ofBranch = (check) => state.viewed?.checkedOut === false && !check.machine;

async function runBusy(mark, path, body) {
  state.busy = pendingAction(state.busy, mark);
  state.nav.redraw?.();
  try {
    await state.nav.post(path, body);
  } finally {
    state.busy = settleAction(state.busy, mark);
    state.nav.redraw?.();
  }
}

function confirmFix({ id, title, fix }) {
  const line = fixLine(fix);
  const blocked = Boolean(fix.command) && needsValue(line);
  const note = blocked
    ? 'Replace each <value> and run the command in a terminal.'
    : 'The command runs in the repo folder. Its output shows in the panel (Ctrl J).';
  ask(`Fix: ${title}`, [h('pre', { class: 'fix-command' }, line), h('p', {}, note)], {
    label: 'Run',
    disabled: blocked,
    submit: () => void state.nav.post('/action', { action: 'health-fix', id }),
  });
}

async function openFile({ id, title }) {
  let detail;
  try {
    const response = await fetch(`/health-file?id=${encodeURIComponent(id)}${branchQuery(state.viewed, '&')}`);
    detail = await response.json();
  } catch (error) {
    detail = { error: failureOf(error) };
  }
  const body = detail.error ? h('p', {}, detail.error) : h('pre', { class: 'fix-file' }, detail.text);
  ask(detail.file ?? title, [body], {});
}

function actionOf(check) {
  if (ofBranch(check)) {
    const opens = check.fix?.open && check.group !== 'context';
    return opens ? { word: 'Open', run: () => void openFile(check) } : null;
  }
  if (check.id === 'search-reachable') {
    const body = { provider: check.provider };
    return { word: 'Run', run: () => void runBusy(markOf(check), '/health-run', body) };
  }
  if (check.id === 'model-check') {
    const body = { provider: check.provider, check: check.id };
    return { word: 'Run', run: () => void runBusy(markOf(check), '/health-run', body) };
  }
  if (fixLine(check.fix)) {
    return { word: 'Fix', run: () => confirmFix(check) };
  }
  const opens = check.fix?.open && check.group !== 'context';
  return opens ? { word: 'Open', run: () => void openFile(check) } : null;
}

function reviewButton(check) {
  const { id, review } = check;
  const mark = `review:${id}`;
  const click = () => void runBusy(mark, '/health-review', { id });
  return review && !ofBranch(check) ? button('Review', mark, { click }) : null;
}

function findingsOf({ review }) {
  if (!review?.findings?.length) {
    return null;
  }
  const items = review.findings.map(({ message, file, line }) => {
    const at = [file, line].filter(Boolean).join(':');
    const linked = line && review.files.includes(file);
    const href = linked ? `#health/docs/lines/${encodeURIComponent(file)}/${line}` : null;
    const ref = href ? h('a', { href }, at) : at;
    return h('li', {}, ...(at ? [ref, ' '] : []), message);
  });
  return h('ul', { class: 'check-findings' }, ...items);
}

function buttonsOf(check) {
  const action = actionOf(check);
  const first = action ? button(action.word, markOf(check), { click: action.run }) : null;
  const page = DOC_PAGES[check.id];
  if (check.group !== 'context' && !page) {
    return first;
  }
  const click = () => state.nav.go(page ? `#health/docs/${page}` : '#health/docs');
  const view = button('View', `view:${check.id}`, { click });
  return h('div', { class: 'check-actions' }, first, reviewButton(check), view);
}

function button(text, mark, { primary = false, click }) {
  const running = isBusy(state.busy, mark);
  const props = { type: 'button', class: primary ? 'primary' : null, 'data-item': mark };
  if (running) {
    Object.assign(props, { disabled: true, 'aria-busy': 'true', 'data-sent': '' });
  }
  const el = h('button', props, labelOf(text, running));
  el.addEventListener('click', click);
  return el;
}

const PER_PROVIDER = new Set(['search-reachable', 'model-check']);

const markOf = ({ id, provider }) => (PER_PROVIDER.has(id) ? `${id}:${provider}` : id);

function usageOf(detail) {
  const windows = [...String(detail).matchAll(/(?<used>\d+)%(?: \(resets (?<at>[^)]+)\))?/gu)];
  const [top] = windows.map((match) => match.groups).toSorted((a, b) => Number(b.used) - Number(a.used));
  return top ? { used: Number(top.used), resets: top.at ?? 'unknown' } : null;
}

function usageBar({ used, resets }, tone) {
  const label = `Plan usage: ${used}% used, resets ${resets}`;
  const bar = h('i', { style: `--used:${Math.min(100, used)}%` });
  return h('div', { class: 'progress', role: 'img', 'aria-label': label, 'data-tone': tone }, bar);
}

function runLink({ url }) {
  return url?.startsWith('https://') ? [' · ', h('a', { href: url, target: '_blank', rel: 'noopener' }, 'CI run')] : [];
}

export function row(check, { name = check.title, note = null, usage = null } = {}) {
  const status = STATUS[check.status];
  const blocks = check.blocking && check.status === 'fail';
  const word = h('span', { class: 'sr-only' }, ` (${status.word})`);
  const detail = usage ? `${usage.used}% used · resets ${usage.resets}` : check.detail;
  const after = blocks && !ofBranch(check) ? 'blocks Start' : note;
  const cost = check.review?.costUsd === undefined ? null : `review $${check.review.costUsd.toFixed(4)}`;
  const facts = h('p', {}, [detail, cost, after].filter(Boolean).join(' · '), ...runLink(check));
  const machine = check.machine
    ? h('span', { class: 'chip', title: 'Read on this machine, the same on every branch' }, 'this machine')
    : null;
  const title = h('h3', {}, name, word, machine);
  return h(
    'li',
    { class: 'check', 'data-check': check.id, 'data-status': check.status, tabindex: '-1' },
    h('span', { class: 'check-icon', 'data-tone': status.tone, title: status.word }, icon(status.icon)),
    h('div', {}, title, usage ? usageBar(usage, status.tone) : null, facts),
    buttonsOf(check),
    findingsOf(check),
  );
}

const localTime = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function budget({ name, used, limit, remaining, reset }) {
  const share = limit > 0 ? Math.round((100 * used) / limit) : 0;
  let tone = share > 80 ? 'amber' : 'green';
  if (remaining <= 0) {
    tone = 'red';
  }
  const resets = localTime(reset * 1000);
  const label = `${name}: ${used} of ${limit} used, resets ${resets}`;
  const bar = h('i', { style: `--used:${Math.min(100, share)}%` });
  return [h('p', {}, label), h('div', { class: 'progress', role: 'img', 'aria-label': label, 'data-tone': tone }, bar)];
}

function waitsLine({ count, last }) {
  const text = last
    ? `Rate-limit waits in the last hour: ${count} · last ${localTime(last.at)}, ${last.call}`
    : 'No rate-limit wait in the last hour';
  return h('p', {}, text);
}

function apiCard(check) {
  const status = STATUS[check.status];
  const body = check.budgets ? [...check.budgets.flatMap(budget), waitsLine(check.waits)] : [h('p', {}, check.detail)];
  return h(
    'article',
    { class: 'card', 'data-card': check.id },
    h('header', {}, h('h3', {}, check.title)),
    h(
      'ul',
      {},
      h(
        'li',
        { class: 'check', 'data-check': check.id, 'data-status': check.status, tabindex: '-1' },
        h('span', { class: 'check-icon', 'data-tone': status.tone, title: status.word }, icon(status.icon)),
        h('div', {}, h('span', { class: 'sr-only' }, status.word), ...body),
      ),
    ),
  );
}

function cardRow(check, name, isDefault) {
  const note = !isDefault && check.status === 'fail' ? 'does not block Start' : null;
  const usage = check.id === 'plan-usage' && check.status !== 'fail' ? usageOf(check.detail) : null;
  return row(check, { name, note, usage });
}

function card(id, checks, { model, main }) {
  const isDefault = id === main;
  const rows = CARD_ROWS.map(([checkId, name]) => {
    const check = checks.find((c) => c.provider === id && c.id === checkId);
    return check ? cardRow(check, name, isDefault) : null;
  });
  return h(
    'article',
    { class: 'card', 'data-provider': id },
    h(
      'header',
      {},
      icon(`provider-${id}`),
      h('h3', {}, providerNameOf(model, id)),
      isDefault ? h('span', { class: 'provider-default' }, 'default') : null,
    ),
    h('ul', {}, ...rows),
  );
}

const onCard = (check) => Boolean(check.provider) && CARD_ROWS.some(([id]) => id === check.id);

function cards(checks, model) {
  const main = model.defaultProvider ?? model.provider?.id ?? 'claude';
  const ids = [...new Set(checks.filter(onCard).map((c) => c.provider))];
  const ordered = ids.toSorted((a, b) => Number(b === main) - Number(a === main));
  return ids.length > 0
    ? h('div', { class: 'provider-cards' }, ...ordered.map((id) => card(id, checks, { model, main })))
    : null;
}

function group(id, checks, model) {
  const counted = checks.filter((c) => COUNTED.has(c.status));
  const passed = counted.filter((c) => c.status === 'pass').length;
  const plain = checks.filter((c) => !onCard(c) && c.id !== 'github-api');
  const api = checks.find((c) => c.id === 'github-api');
  return h(
    'section',
    { class: 'health-group', 'data-group': id },
    h('header', {}, h('h2', {}, GROUPS[id] ?? id), h('span', {}, `${passed} of ${counted.length}`)),
    cards(checks, model),
    api ? h('div', { class: 'provider-cards' }, apiCard(api)) : null,
    h('ul', {}, ...plain.map((check) => row(check))),
  );
}

function groups({ checks }, model) {
  const ids = [...new Set(checks.map((c) => c.group))];
  const sections = ids.map((id) =>
    group(
      id,
      checks.filter((c) => c.group === id),
      model,
    ),
  );
  return h('div', { class: 'health-groups' }, ...sections);
}

function runGc() {
  void state.nav.post('/action', { key: null, action: 'gc', args: {} });
}

function warningRow({ id, text, command, blocking }) {
  return h(
    'li',
    { class: 'banner', 'data-check': id },
    h(
      'div',
      { class: 'left-text' },
      h('p', {}, blocking ? `${text} · blocks Start` : text),
      command ? h('code', {}, command) : null,
    ),
    id === 'stale' ? button('Clean up', 'gc', { click: runGc }) : null,
  );
}

function leftovers(warnings) {
  if (warnings.length === 0) {
    return null;
  }
  return h(
    'section',
    { class: 'health-group' },
    h('header', {}, h('h2', {}, 'Warnings')),
    h('ul', { class: 'health-left' }, ...warnings.map((warning) => warningRow(warning))),
  );
}

function ring({ checks, score }) {
  const total = checks.filter((c) => COUNTED.has(c.status)).length;
  let start = 0;
  const arcs = ['pass', 'warn', 'fail'].map((status) => {
    const share = (100 * checks.filter((c) => c.status === status).length) / (total || 1);
    const arc = s('circle', {
      cx: 32,
      cy: 32,
      r: 28,
      pathLength: 100,
      'data-tone': STATUS[status].tone,
      'stroke-dasharray': `${Math.max(0, share - 1)} ${100 - Math.max(0, share - 1)}`,
      'stroke-dashoffset': -start,
    });
    start += share;
    return share > 0 ? arc : null;
  });
  const chart = s('svg', { viewBox: '0 0 64 64', 'aria-hidden': 'true' }, ...arcs);
  return h(
    'div',
    { class: 'ring', role: 'img', 'aria-label': `Health score ${score}` },
    chart,
    h('strong', {}, String(score)),
  );
}

function blockingButton(checks) {
  const check = checks.find((c) => c.blocking && c.status === 'fail');
  if (!check) {
    return null;
  }
  const action = actionOf(check);
  const click =
    action?.run ??
    (() => {
      const target = document.querySelector(`[data-check="${CSS.escape(check.id)}"]`);
      target?.scrollIntoView({ block: 'center' });
      target?.focus();
    });
  return button(`${action?.word ?? 'Show'} the blocking check`, `hero:${check.id}`, { primary: true, click });
}

function hero(health) {
  const others = health.checks.filter((c) => c.status === 'warn' || (c.status === 'fail' && !c.blocking)).length;
  const many = others > 0 ? `${others} other checks need work and do not block.` : 'No other check needs work.';
  const sub = others === 1 ? '1 other check needs work and does not block.' : many;
  const words = h('div', {}, h('h2', {}, healthSentence(health)), h('p', {}, sub));
  return h('section', { class: 'health-hero' }, ring(health), words, blockingButton(health.checks));
}

function waitWords(viewed) {
  if (viewed.checkedOut) {
    return 'The checks have no result yet.';
  }
  return state.branch.error ?? `Checking ${branchName(viewed)}: its files are read from git, nothing is checked out.`;
}

const shownHealth = (model, viewed) => (viewed.checkedOut ? model?.health : state.branch.health);

function readiness(model, viewed) {
  const health = shownHealth(model, viewed);
  const left = leftovers(model?.warnings ?? []);
  const reading = pendingNote(['stale'], model);
  return health
    ? [hero(health), left, reading, groups(health, model)]
    : [h('p', { class: 'health-wait' }, waitWords(viewed)), left, reading];
}

function seenOf(model, viewed) {
  const names = [model?.defaultProvider, model?.provider, model?.providers];
  return JSON.stringify([
    viewed,
    shownHealth(model, viewed) ?? null,
    state.branch.error,
    model?.warnings ?? [],
    names,
    [...state.busy],
    sourcePending('stale', model),
  ]);
}

export function render(el, model, nav) {
  state.nav = nav;
  const [page, ...rest] = typeof nav?.arg === 'string' ? nav.arg.split('/') : [];
  const viewed = viewedBranch(model?.webui?.head);
  state.viewed = viewed;
  if (page === 'docs') {
    petSees('health', healthDocsContext(rest));
    renderDocs(el, rest, viewed);
    return;
  }
  readBranch(viewed);
  petSees(
    'health',
    healthContext({ health: shownHealth(model, viewed), branch: viewed.name, warnings: model?.warnings ?? [] }),
  );
  const seen = seenOf(model, viewed);
  if (el.querySelector(':scope > .health')?.dataset.seen === seen) {
    return;
  }
  const head = h(
    'header',
    { class: 'health-head' },
    h('h1', {}, 'Health'),
    h('p', {}, 'What must be green for agents to work well in this repo.'),
  );
  el.replaceChildren(head, h('div', { class: 'health', 'data-seen': seen }, ...readiness(model, viewed)));
}
