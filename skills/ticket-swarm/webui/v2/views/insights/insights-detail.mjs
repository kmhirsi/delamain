import { h, titledList } from '../../shell/dom.mjs';
import { issueUrl } from '../../shell/router.mjs';
import { tierName } from '../../shell/marks.mjs';
import { columns, daysOf, hbars } from './insights-charts.mjs';
import { bar, clockOf, dayName, minutes, roleName, roleOrb, stageName, usd, weekdayName } from './insights-marks.mjs';
import { featureCell, headRow, more, rowLink, titleOf } from './insights-tables.mjs';
import { tileRow } from './insights-tiles.mjs';
import { card, compact, emptyText, percent, plural, sec } from './viz.mjs';

const RUNS_SHOWN = 8;
const TICKETS_SHOWN = 10;

function crumbs(trail, hrefOf) {
  const links = trail.slice(0, -1).map(([name, to]) => h('a', { href: hrefOf(to) }, name));
  const parts = links.flatMap((link) => [link, h('span', { 'aria-hidden': 'true' }, '›')]);
  return h('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, ...parts, h('span', {}, trail.at(-1)[0]));
}

const tierOf = (run) => (run.model ? `${tierName(run.model)}${run.effort ? ` · ${run.effort}` : ''}` : '—');

function ticketCell(run) {
  if (run.ticket == null) {
    return run.n ? featureCell(run.n, 'the whole feature', `#feature/${run.n}`, 'l') : h('td', { class: 'l' }, '—');
  }
  const href = run.n ? `#feature/${run.n}?sel=${run.ticket}` : null;
  return featureCell(run.ticket, run.n && run.n !== run.ticket ? `in #${run.n}` : '', href, 'l');
}

function runsTable(runs, { names, cells, go, all, onAll, block }) {
  if (runs.length === 0) {
    return h('div', { class: 'card' }, emptyText('No run in this range.'));
  }
  const shown = all ? runs : runs.slice(0, RUNS_SHOWN);
  const rows = shown.map((run) => {
    const tr = h('tr', {}, ...cells(run));
    return run.n ? rowLink(tr, `#feature/${run.n}?sel=${run.ticket}`, go) : tr;
  });
  const rest = runs.length > shown.length ? more(`Show all ${runs.length} runs`, onAll) : null;
  return h(
    'div',
    { class: 'card', 'data-block': block },
    h('table', { class: 'grid runs' }, headRow(names), h('tbody', {}, ...rows)),
    rest,
  );
}

function agentPage(d, { hrefOf, go, page, redraw }) {
  const tone = d.agentKind === 'webui' ? 'purple' : 'blue';
  const tiles = tileRow([
    { id: 'spend', name: 'Spend', shown: usd(d.costUsd), note: `${percent(d.share)} of all spend`, tone: 'amber' },
    { id: 'runs', name: 'Runs', shown: String(d.runs), note: `${usd(d.meanCost)} each`, tone },
    {
      id: 'tokens',
      name: 'Mean tokens',
      shown: compact.format(d.meanTokens),
      note: plural(d.compactions, 'compaction'),
      tone,
    },
    {
      id: 'time',
      name: 'Mean time',
      shown: minutes(d.meanMs),
      note: `${plural(d.waited, 'run')} waited on a limit`,
      tone,
    },
    {
      id: 'failed',
      name: 'Runs in a failed round',
      shown: percent(d.failedShare),
      note: h('span', { class: 'bad' }, `${usd(d.wasted)} wasted`),
      tone: 'red',
    },
  ]);
  const days = daysOf(d.byDay);
  const perDay = card({ id: 'agent-days', title: `${roleName(d.role)} spend per day` }, [
    ...columns(
      days.map((x) => x.costUsd),
      {
        tip: (v, i) => `${weekdayName(days[i].day)}: ${usd(v)}`,
        href: (i) => hrefOf(`day/${days[i].day}`),
        labels: days.map((x, i) => (i % Math.ceil(days.length / 12) === 0 ? String(Number(x.day.slice(8))) : '')),
        tone,
      },
    ),
  ]);
  const tiers = d.byTier.map((t) =>
    h(
      'tr',
      {},
      h('td', {}, tierName(t.tier)),
      h('td', {}, String(t.runs)),
      h('td', {}, usd(t.costUsd)),
      h('td', {}, usd(t.meanCost)),
    ),
  );
  const byTier = card({ id: 'agent-tiers', title: 'By tier', flush: true }, [
    h('table', { class: 'grid' }, headRow([['Tier'], ['Runs'], ['Spend'], ['Mean']]), h('tbody', {}, ...tiers)),
  ]);
  const runs = runsTable(d.top, {
    block: 'agent-runs',
    names: [['When'], ['Ticket', 'l'], ['Tier'], ['Cost'], ['Tokens'], ['Time'], ['Compactions']],
    cells: (r) => [
      h('td', {}, `${dayName(r.t)} ${clockOf(r.t)}`),
      ticketCell(r),
      h('td', {}, tierOf(r)),
      h('td', {}, usd(r.costUsd)),
      h('td', {}, compact.format(r.tokens)),
      h('td', {}, minutes(r.ms)),
      h('td', {}, String(r.compactions ?? 0)),
    ],
    go,
    all: page.allRuns,
    onAll: () => {
      page.allRuns = true;
      redraw();
    },
  });
  return [
    crumbs([['Insights', ''], ['Agents', 'agents'], [roleName(d.role)]], hrefOf),
    h('header', { class: 'fh' }, roleOrb(d.role, d.agentKind, 40), h('h2', {}, roleName(d.role))),
    tiles,
    h('div', { class: 'row wide' }, perDay, byTier),
    sec('Runs', 'costliest first · a row opens the run in its feature', runs),
  ];
}

const dotOf = (r) => h('span', { class: 'dot', 'data-tone': r === 'pass' ? 'green' : 'red', title: r });

function ticketsCard(d, { model, go, page, redraw }) {
  const list = d.list.filter((t) => t.ticket !== d.n || t.rounds.length > 0);
  const max = Math.max(...list.map((t) => t.costUsd), 0) || 1;
  const shown = page.allTickets ? list : list.slice(0, TICKETS_SHOWN);
  const rows = shown.map((t) => {
    const href = `#feature/${d.n}?sel=${t.ticket}`;
    const tr = h(
      'tr',
      { 'data-ticket': String(t.ticket) },
      featureCell(t.ticket, titleOf(model, t.ticket), href),
      h('td', { class: 'l dots' }, ...t.rounds.map(dotOf)),
      h('td', {}, t.passed ? tierName(t.passed) : '—'),
      h('td', {}, String(t.runs)),
      h('td', { class: 'l' }, bar(t.costUsd / max), usd(t.costUsd)),
    );
    return rowLink(tr, href, go);
  });
  const rest =
    list.length > shown.length
      ? more(`Show all ${list.length} tickets`, () => {
          page.allTickets = true;
          redraw();
        })
      : null;
  const head = headRow([['Ticket'], ['Rounds', 'l'], ['Tier that passed'], ['Runs'], ['Spend', 'l spend']]);
  const extra = h('p', {}, 'costliest first · a row opens the ticket');
  return card({ id: 'tickets', title: 'Tickets', flush: true, extra }, [
    list.length > 0
      ? h('table', { class: 'grid tickets' }, head, h('tbody', {}, ...rows))
      : emptyText('No ticket ran.'),
    rest,
  ]);
}

function taughtCard(d, lessons) {
  const tickets = new Set(d.list.map((t) => t.ticket));
  const taught = lessons.filter((l) => (l.tickets ?? []).some((n) => tickets.has(n))).slice(0, 3);
  const body =
    taught.length > 0
      ? [
          titledList(
            { class: 'taught' },
            taught.map((l) => [{}, l.title, l.evidence]),
          ),
        ]
      : [emptyText('No lesson names this feature yet.')];
  return card({ id: 'taught', title: 'What it taught' }, body);
}

function featurePage(d, { model, hrefOf, go, page, redraw, lessons }) {
  const title = titleOf(model, d.n);
  const url = issueUrl(model?.webui?.repo, d.n);
  const causes = d.causes.map((c) => `${stageName(c.stage).toLowerCase()} ${c.count}`).join(' · ');
  const tiles = tileRow([
    {
      id: 'spend',
      name: 'Spend',
      shown: usd(d.costUsd),
      note: `${percent(d.share)} of the swarm spend`,
      tone: 'amber',
    },
    {
      id: 'landed',
      name: 'Tickets landed',
      shown: `${d.landed} of ${d.tickets}`,
      note: `${usd(d.perTicket)} per ticket`,
      tone: 'green',
    },
    {
      id: 'rounds',
      name: 'Rounds',
      shown: String(d.rounds),
      note: `${(d.rounds / Math.max(1, d.tickets)).toFixed(1)} per ticket`,
      tone: 'blue',
    },
    {
      id: 'failed',
      name: 'Failed rounds',
      shown: String(d.failed),
      note: h('span', { class: 'bad' }, causes || 'none'),
      tone: 'red',
    },
    {
      id: 'first',
      name: 'First-pass rate',
      shown: percent(d.firstPass),
      note: `repo: ${percent(d.repoFirstPass)}`,
      tone: 'blue',
    },
  ]);
  const roles = d.byRole.map((r) => ({
    id: r.role,
    name: roleName(r.role),
    shown: `${usd(r.costUsd)} · ${plural(r.runs, 'run')}`,
    value: r.costUsd,
    href: hrefOf(`agent/${encodeURIComponent(r.role)}`),
  }));
  const acts = h(
    'span',
    { class: 'acts' },
    h('a', { class: 'button', href: `#feature/${d.n}` }, 'Open in Execution'),
    url ? h('a', { class: 'button', href: url, target: '_blank', rel: 'noopener' }, 'Open on GitHub') : null,
  );
  return [
    crumbs([['Insights', ''], ['Features', 'features'], [`#${d.n}`]], hrefOf),
    h(
      'header',
      { class: 'fh' },
      h('h2', {}, `#${d.n}${title ? ` ${title}` : ''}`),
      h('p', {}, `${dayName(d.from)} to ${dayName(d.to)} · ${plural(d.runs, 'agent run')}`),
      acts,
    ),
    tiles,
    h(
      'div',
      { class: 'row wide' },
      ticketsCard(d, { model, go, page, redraw }),
      h(
        'div',
        { class: 'stack' },
        card({ id: 'by-role', title: 'Spend by agent' }, [hbars(roles, { tone: 'blue' })]),
        taughtCard(d, lessons),
      ),
    ),
  ];
}

function dayPage(d, { data, model, hrefOf, go, page, redraw }) {
  const days = data.spendByDay ?? [];
  const rank = days.filter((x) => x.costUsd > d.costUsd).length;
  const note = rank === 0 ? 'the busiest day of the range' : `day ${rank + 1} of ${days.length} by spend`;
  const top = d.features[0];
  const tiles = tileRow([
    { id: 'spend', name: 'Spend', shown: usd(d.costUsd), note, tone: 'amber' },
    {
      id: 'runs',
      name: 'Agent runs',
      shown: String(d.runs),
      note: `${usd(d.costUsd / Math.max(1, d.runs))} each`,
      tone: 'blue',
    },
    {
      id: 'features',
      name: 'Features at work',
      shown: String(d.features.length),
      note: top ? `#${top.n} took ${percent(top.costUsd / (d.costUsd || 1))}` : 'none',
      tone: 'green',
    },
    { id: 'peak', name: 'Peak hour', shown: `${d.peak}:00`, note: `${usd(d.peakUsd)} in the hour`, tone: 'blue' },
    {
      id: 'waits',
      name: 'Limit waits',
      shown: String(d.waits),
      note: `${Math.round(d.waitedMs / 60e3)} min in all`,
      tone: 'red',
    },
  ]);
  const hours = card({ id: 'hours', title: 'Spend per hour' }, [
    ...columns(d.hours, {
      tip: (v, i) => `${i}:00: ${usd(v)}`,
      labels: d.hours.map((_, i) => (i % 3 === 0 ? `${i}:00` : '')),
      tone: 'amber',
    }),
  ]);
  const max = d.features[0]?.costUsd || 1;
  const byFeature = card({ id: 'day-features', title: 'By feature', flush: true }, [
    d.features.length === 0 ? emptyText('No feature ran this day.') : null,
    d.features.length === 0
      ? null
      : h(
          'table',
          { class: 'brief' },
          h(
            'tbody',
            {},
            ...d.features
              .slice(0, 6)
              .map((f) =>
                h(
                  'tr',
                  {},
                  featureCell(f.n, titleOf(model, f.n), hrefOf(`feature/${f.n}`)),
                  h('td', { class: 'l' }, bar(f.costUsd / max, 'swarm', 80)),
                  h('td', {}, usd(f.costUsd)),
                ),
              ),
          ),
        ),
  ]);
  const roles = d.byRole.slice(0, 6).map((r) => ({
    id: r.role,
    name: roleName(r.role),
    shown: `${plural(r.runs, 'run')} · ${usd(r.costUsd)}`,
    value: r.costUsd,
    href: hrefOf(`agent/${encodeURIComponent(r.role)}`),
  }));
  const runs = runsTable(d.top, {
    block: 'day-runs',
    names: [['At'], ['Agent', 'l'], ['Ticket', 'l'], ['Tier'], ['Time'], ['Cost']],
    cells: (r) => [
      h('td', {}, clockOf(r.t)),
      h('td', { class: 'who l' }, roleOrb(r.role, null), roleName(r.role)),
      ticketCell(r),
      h('td', {}, tierOf(r)),
      h('td', {}, minutes(r.ms)),
      h('td', {}, usd(r.costUsd)),
    ],
    go,
    all: page.allRuns,
    onAll: () => {
      page.allRuns = true;
      redraw();
    },
  });
  return [
    crumbs([['Insights', ''], ['Spend', 'spend'], [weekdayName(d.day)]], hrefOf),
    tiles,
    hours,
    h(
      'div',
      { class: 'row even' },
      byFeature,
      card({ id: 'day-roles', title: 'By agent' }, [hbars(roles, { tone: 'blue' })]),
    ),
    sec('Costliest runs of the day', null, runs),
  ];
}

export function detailPage(data, look) {
  const d = data.detail;
  if (!d) {
    return [emptyText('Nothing to show here in this range.')];
  }
  if (d.kind === 'agent') {
    return agentPage(d, look);
  }
  if (d.kind === 'feature') {
    return featurePage(d, look);
  }
  return dayPage(d, { ...look, data });
}
