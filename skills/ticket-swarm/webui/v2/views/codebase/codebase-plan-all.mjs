import { h } from '../../shell/dom.mjs';
import { batchSeedOf, isHint, keptOf } from './codebase-findings.mjs';
import { findingsOf } from './codebase-lens.mjs';

const SIDES = [
  ['structure', 'Structure'],
  ['security', 'Security'],
  ['quality', 'Code quality'],
];
const TITLE = 'Open a new feature with these findings written as the idea. Nothing is created until you send it.';

const problemsOf = (findings) => findings.filter((one) => !isHint(one));

function problemsOrHints(findings) {
  const problems = problemsOf(findings);
  return problems.length > 0 ? problems : findings;
}

const countOf = (findings) => {
  const hints = findings.every((one) => isHint(one));
  const word = findings.length === 1 ? 'hint' : 'hints';
  return hints ? `${findings.length} ${word}` : String(findings.length);
};

export function sidesOf(snapshot, { place, lens, found }) {
  return SIDES.map(([id, name]) => {
    const own = id === lens;
    const all = keptOf(own ? found : findingsOf(snapshot, id, place));
    return { id, name, findings: own ? problemsOrHints(all) : problemsOf(all) };
  }).filter((side) => side.findings.length > 0);
}

export function planSets(sides, { found, query = '' }) {
  if (query) {
    return { all: problemsOrHints(keptOf(found, query)), sides: [] };
  }
  const problems = sides.flatMap((side) => problemsOf(side.findings));
  const all = problems.length > 0 ? problems : sides.flatMap((side) => side.findings);
  return { all, sides: sides.length > 1 ? sides : [] };
}

export function planAll(snapshot, { place, lens, found, scope }) {
  const sides = sidesOf(snapshot, { place, lens, found });
  const hrefOf = (findings, narrow) => `#plan?${new URLSearchParams(batchSeedOf(findings, scope, narrow))}`;
  const whole = h('a', { class: 'button cb-plan-all', 'data-act': 'plan-findings', title: TITLE });
  const each = h('span', { class: 'cb-plan-sides' });
  const draw = (query) => {
    const sets = planSets(sides, { found, query });
    whole.hidden = sets.all.length === 0;
    whole.textContent = `Plan the fix of ${query ? 'these' : 'all'} ${sets.all.length}`;
    whole.href = hrefOf(sets.all, { query, place });
    each.hidden = sets.sides.length === 0;
    each.replaceChildren(
      ...sets.sides.map((side) =>
        h(
          'a',
          {
            href: hrefOf(side.findings, { lens: side.id, place }),
            'data-side': side.id,
            title: `Plan only the findings of ${side.name}`,
          },
          `${side.name} ${countOf(side.findings)}`,
        ),
      ),
    );
  };
  return { el: h('div', { class: 'cb-plan' }, whole, each), draw };
}
