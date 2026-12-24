import { h } from '../../shell/dom.mjs';
import { tierName } from '../../shell/marks.mjs';
import { CAUSE_TABS, causesCard, hbars, matrixCard, passCard } from './insights-charts.mjs';
import { stageName, usd } from './insights-marks.mjs';
import { headRow, more, rowLink } from './insights-tables.mjs';
import { card, emptyText, percent, sec, total } from './viz.mjs';

const SHOWN = 9;

const TITLES = {
  gates: 'Rounds stopped by the repo gates',
  review: 'Rounds stopped by review',
  build: 'Rounds stopped by the build',
  other: 'Rounds stopped by other causes',
};

const NOTES = {
  gates: 'A round that fails the gates pays its coder and tester, and no reviewer.',
  review: 'A round that fails review pays its coder, its tester and its reviewer.',
  build: 'A round that fails the build pays the agents that ran before it stopped.',
  other: 'These rounds stopped at a handoff, a merge or another step of the runner.',
};

function stagesOf(tab, failures) {
  if (tab.stages.length > 0) {
    return tab.stages;
  }
  const named = new Set(CAUSE_TABS.flatMap((t) => t.stages));
  return failures.map((f) => f.stage).filter((stage) => !named.has(stage));
}

function groupOf(tab, failures) {
  const stages = stagesOf(tab, failures);
  const list = failures.filter((f) => stages.includes(f.stage));
  return {
    tab,
    list,
    count: total(list.map((f) => f.count)),
    costUsd: total(list.map((f) => f.costUsd)),
    share: total(list.map((f) => f.share)),
    rounds: list.flatMap((f) => f.rounds ?? []).toSorted((a, b) => String(b.at).localeCompare(String(a.at))),
  };
}

function causeTabs(groups, current, hrefOf) {
  const links = groups.map(({ tab, count }) =>
    h(
      'a',
      { href: hrefOf(`rounds/${tab.id}`), 'aria-current': tab.id === current ? 'true' : null, 'data-cause': tab.id },
      `${tab.name} · ${count}`,
    ),
  );
  return h('nav', { class: 'seg causes', 'aria-label': 'Cause' }, ...links);
}

function roundRow(r, go) {
  const href = r.n ? `#feature/${r.n}?sel=${r.ticket}` : null;
  const ticket = h(
    'td',
    { class: 'l' },
    href ? h('a', { href }, `#${r.ticket}`) : `#${r.ticket}`,
    r.n && r.n !== r.ticket ? h('small', {}, `in #${r.n}`) : null,
  );
  const tr = h(
    'tr',
    {},
    ticket,
    h('td', {}, String(r.round)),
    h('td', {}, r.tier ? tierName(r.tier) : '—'),
    h('td', { class: 'l wrap mono', title: r.what ?? '' }, r.what ?? ''),
  );
  return href ? rowLink(tr, href, go) : tr;
}

function roundsCard(group, { go, all, onAll }) {
  const title = TITLES[group.tab.id];
  const extra = [h('p', {}, 'newest first · a row opens the round')];
  if (group.rounds.length === 0) {
    return card({ id: 'failed', title, extra }, [emptyText('No round stopped here in this range.')]);
  }
  const shown = all ? group.rounds : group.rounds.slice(0, SHOWN);
  const head = headRow([['Ticket', 'l'], ['Round'], ['Tier'], ['What failed', 'l']]);
  const table = h('table', { class: 'grid failed' }, head, h('tbody', {}, ...shown.map((r) => roundRow(r, go))));
  const rest = group.rounds.length > shown.length ? more(`Show all ${group.rounds.length}`, onAll) : null;
  return card({ id: 'failed', title, extra, flush: true }, [table, rest]);
}

function whatCard(group) {
  const gates = group.list.flatMap((f) => f.gates ?? []);
  if (group.tab.id === 'gates' && gates.length > 0) {
    const rows = gates.map((g) => ({ name: g.cmd, shown: String(g.count), value: g.count, mono: true }));
    return card({ id: 'gate', title: 'The gate that failed' }, [hbars(rows)]);
  }
  const rows = group.list.map((f) => ({ name: stageName(f.stage), shown: String(f.count), value: f.count }));
  return card({ id: 'gate', title: 'The step that failed' }, [
    rows.length > 0 ? hbars(rows) : emptyText('Nothing failed here.'),
  ]);
}

function costCard(group) {
  return card({ id: 'cost', title: 'Cost of these rounds' }, [
    h('p', { class: 'say' }, usd(group.costUsd), h('span', {}, ` · ${percent(group.share)} of the wasted spend`)),
    h('p', { class: 'note' }, NOTES[group.tab.id]),
  ]);
}

function findingsOf(failures, many) {
  const review = failures.find((f) => f.stage === 'review');
  const list = (review?.findings ?? []).slice(0, many ? 8 : 4);
  const title = 'Review findings';
  const note = 'a sample, for the Review tab';
  if (list.length === 0) {
    return sec(title, note, h('div', { class: 'card' }, emptyText('No review finding in this range.')));
  }
  const rows = list.map((f) =>
    h(
      'tr',
      {},
      h('td', { class: 'l' }, `#${f.ticket}`),
      h('td', {}, `round ${f.round}`),
      h('td', { class: 'l wrap', title: f.text }, f.text),
    ),
  );
  const found = sec(
    title,
    note,
    h('div', { class: 'card' }, h('table', { class: 'grid sample' }, h('tbody', {}, ...rows))),
  );
  found.setAttribute('data-block', 'findings');
  return found;
}

export function roundsTab(data, { cause, hrefOf, go, all, onAll }) {
  const failures = data.failures ?? [];
  const groups = CAUSE_TABS.map((tab) => groupOf(tab, failures));
  const current = groups.find((g) => g.tab.id === cause) ?? groups[0];
  return [
    sec(
      'Rounds',
      'how often work passes, and what stops it',
      h('div', { class: 'row three' }, passCard(data), causesCard(data, { hrefOf }), matrixCard(data)),
    ),
    h('section', { class: 'sec' }, causeTabs(groups, current.tab.id, hrefOf)),
    h(
      'div',
      { class: 'row wide' },
      roundsCard(current, { go, all, onAll }),
      h('div', { class: 'stack' }, whatCard(current), costCard(current)),
    ),
    findingsOf(failures, current.tab.id === 'review'),
  ];
}
