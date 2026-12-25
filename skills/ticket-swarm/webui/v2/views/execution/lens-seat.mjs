import { h } from '../../shell/dom.mjs';
import { VIEW_NAMES } from '../../shell/seat.mjs';
import { heldFor, hostView } from '../contract/contract-host.mjs';
import { contractItems, withVerdict } from '../contract/contract-items.mjs';
import { screensSection } from '../contract/contract-screens.mjs';
import { contractFor } from './contract.mjs';
import { awayBanner } from './contract-away.mjs';
import { emptyLens, loadingLens } from './lens-parts.mjs';
import { uiEmpty, uiRows } from './lens-ui.mjs';
import { verdictEl } from './verdict.mjs';

const agreedIn = (contract, part) =>
  withVerdict(contractItems(contract.impact, { screens: contract.screens }), contract.verdict)[part];

function screensOf(contract, context, { redraw, query, link }) {
  const rows = uiRows(contract, redraw);
  const el = () =>
    rows.length > 0
      ? screensSection({
          rows,
          picked: rows.some(({ id }) => id === query.shot) ? query.shot : rows[0].id,
          pick: (id) => {
            location.hash = link({ shot: id });
          },
        })
      : h('div', { class: 'ct-empty' }, uiEmpty(context));
  return { key: [rows.map(({ id, say }) => [id, say]), query.shot], list: [{ id: 'screens', name: 'Screens', el }] };
}

export function extrasOf(part, contract, version, context, tools) {
  const { feature } = context;
  const { impact, branch, verdict } = contract;
  const screens = part === 'ui' ? screensOf(contract, context, tools) : null;
  return {
    key: JSON.stringify([feature.n, part, version, context.phase, screens?.key]),
    impact,
    branch,
    items: agreedIn(contract, part),
    held: heldFor(`p${feature.n}`, part),
    title: VIEW_NAMES[part],
    lead: part === 'story' ? (impact?.story?.text?.split(/, so that /u)[0] ?? null) : null,
    top: () => [verdictEl(verdict)].filter(Boolean),
    foot: () => [],
    onPick: () => {},
    sections: screens?.list ?? [],
  };
}

export const seatLens = (part) => (context, tools) => {
  const { contract, error, loading, version } = contractFor(context, tools.redraw);
  if (loading) {
    return { seen: 'loading', draw: () => [loadingLens()] };
  }
  if (!contract) {
    return { seen: error, draw: () => [emptyLens('live', 'The contract could not be read', error)] };
  }
  const away = awayBanner(contract, context);
  return {
    seen: ['seat', part, away !== null],
    draw: () => [away, h('div', { class: 'ex-host' })].filter(Boolean),
    after: (el) =>
      void hostView(el.querySelector(':scope > .ex-host'), part, extrasOf(part, contract, version, context, tools), {
        model: context.model,
        redraw: tools.redraw,
      }),
  };
};
