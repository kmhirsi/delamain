import { h } from '../../shell/dom.mjs';
import { bar, dayName, minutes, roleAbout, roleName, roleOrb, usd } from './insights-marks.mjs';
import { card, compact, emptyText, percent } from './viz.mjs';

export const FEATURES_SHOWN = 12;

export function titleOf(model, n) {
  const features = model?.features ?? [];
  const feature = features.find((f) => f.n === n);
  if (feature) {
    return feature.title ?? '';
  }
  return features.flatMap((f) => f.tickets ?? []).find((t) => t.n === n)?.title ?? '';
}

export function rowLink(tr, href, go) {
  tr.setAttribute('data-href', href);
  tr.addEventListener('click', (event) => {
    if (!event.target.closest?.('a, button')) {
      go?.(href);
    }
  });
  return tr;
}

export const headRow = (names) =>
  h('thead', {}, h('tr', {}, ...names.map(([name, cls]) => h('th', { scope: 'col', class: cls ?? null }, name))));

export const more = (text, run) => {
  const button = h('button', { type: 'button', class: 'more' }, text);
  button.addEventListener('click', run);
  return button;
};

export const featureCell = (n, title, href, cls = 'wrap') =>
  h('td', { class: cls }, href ? h('a', { href }, `#${n}`) : `#${n}`, title ? h('small', {}, title) : null);

function agentRow(a, { max, hrefOf, go }) {
  const href = hrefOf(`agent/${encodeURIComponent(a.role)}`);
  const name = h(
    'td',
    { class: 'who' },
    roleOrb(a.role, a.kind),
    h('a', { href }, roleName(a.role)),
    a.kind === 'webui' ? h('span', { class: 'chip', 'data-tone': 'purple' }, 'new') : null,
    roleAbout(a.role) ? h('small', {}, roleAbout(a.role)) : null,
  );
  const spend = h('td', { class: 'l' }, bar(a.costUsd / max, a.kind), usd(a.costUsd), h('small', {}, percent(a.share)));
  const cells = [
    h('td', {}, String(a.runs)),
    spend,
    h('td', {}, usd(a.meanCost)),
    h('td', {}, compact.format(a.meanTokens)),
    h('td', {}, minutes(a.meanMs)),
    h('td', {}, usd(a.topUsd)),
  ];
  return rowLink(h('tr', { 'data-role': a.role }, name, ...cells), href, go);
}

export function agentsTable({ agents }, { hrefOf, go }) {
  if (agents.length === 0) {
    return h('section', { class: 'card' }, emptyText('No agent ran in this range.'));
  }
  const max = agents[0].costUsd || 1;
  const head = headRow([
    ['Agent'],
    ['Runs'],
    ['Spend', 'l spend'],
    ['Mean cost'],
    ['Mean tokens'],
    ['Mean time'],
    ['Costliest run'],
  ]);
  const legend = h(
    'p',
    { class: 'legend' },
    h('span', { class: 'bar', 'aria-hidden': 'true' }),
    'Swarm agents',
    h('span', { class: 'bar ui', 'aria-hidden': 'true' }),
    'Web UI agents',
  );
  const rows = agents.map((a) => agentRow(a, { max, hrefOf, go }));
  return h(
    'section',
    { class: 'card', 'data-block': 'agents', 'aria-label': 'Agents' },
    h('table', { class: 'grid agents' }, head, h('tbody', {}, ...rows)),
    legend,
  );
}

function featureRow(f, { max, model, hrefOf, go }) {
  const href = hrefOf(`feature/${f.n}`);
  const cells = [
    featureCell(f.n, titleOf(model, f.n), href),
    h('td', {}, dayName(f.last)),
    h('td', {}, `${f.landed} of ${f.tickets}`),
    h('td', {}, String(f.rounds)),
    h('td', {}, f.failed > 0 ? h('span', { class: 'bad' }, String(f.failed)) : '0'),
    h('td', { class: 'l' }, bar(f.costUsd / max), usd(f.costUsd)),
    h('td', {}, f.landed > 0 ? usd(f.perTicket) : '—'),
  ];
  return rowLink(h('tr', { 'data-feature': String(f.n) }, ...cells), href, go);
}

export function featuresTable({ features }, { model, hrefOf, go, all, onAll }) {
  if (features.length === 0) {
    return h('section', { class: 'card' }, emptyText('No feature ran in this range.'));
  }
  const max = features[0].costUsd || 1;
  const shown = all ? features : features.slice(0, FEATURES_SHOWN);
  const head = headRow([
    ['Feature'],
    ['Last run'],
    ['Landed'],
    ['Rounds'],
    ['Failed'],
    ['Spend', 'l spend'],
    ['Per ticket'],
  ]);
  const rows = shown.map((f) => featureRow(f, { max, model, hrefOf, go }));
  const rest = features.length > shown.length ? more(`Show all ${features.length} features`, onAll) : null;
  return h(
    'section',
    { class: 'card', 'data-block': 'features', 'aria-label': 'Features' },
    h('table', { class: 'grid features' }, head, h('tbody', {}, ...rows)),
    rest,
  );
}

const allLink = (href) => h('a', { class: 'right', href }, 'All →');

export function topAgents({ agents }, { hrefOf }) {
  const max = agents[0]?.costUsd || 1;
  const rows = agents
    .slice(0, 5)
    .map((a) =>
      h(
        'tr',
        { 'data-role': a.role },
        h(
          'td',
          { class: 'who' },
          roleOrb(a.role, a.kind),
          h('a', { href: hrefOf(`agent/${encodeURIComponent(a.role)}`) }, roleName(a.role)),
        ),
        h('td', { class: 'l' }, bar(a.costUsd / max, a.kind, 80)),
        h('td', {}, usd(a.costUsd)),
      ),
    );
  const body =
    rows.length > 0 ? [h('table', { class: 'brief' }, h('tbody', {}, ...rows))] : [emptyText('No agent ran.')];
  return card({ id: 'top-agents', title: 'Top agents', extra: allLink(hrefOf('agents')), flush: true }, body);
}

export function topFeatures({ features }, { model, hrefOf }) {
  const rows = features
    .slice(0, 5)
    .map((f) =>
      h(
        'tr',
        { 'data-feature': String(f.n) },
        featureCell(f.n, titleOf(model, f.n), hrefOf(`feature/${f.n}`)),
        h('td', {}, usd(f.costUsd)),
      ),
    );
  const body =
    rows.length > 0 ? [h('table', { class: 'brief' }, h('tbody', {}, ...rows))] : [emptyText('No feature ran.')];
  return card(
    { id: 'top-features', title: 'Costliest features', extra: allLink(hrefOf('features')), flush: true },
    body,
  );
}
