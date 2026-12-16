// The agent review in the panel of a part or an area (SPEC 5.10). A review is asked only by the Review button; the
// server keeps its answer until a file of the place changes. Dismiss hides a candidate while the page is open.
import { h } from '../../shell/dom.mjs';
import { failureOf } from '../../shell/failure.mjs';

const SKILL = 'improve-codebase-architecture';

/** The answers of this page and the candidates dismissed, so a redraw of the panel keeps them. */
const answers = new Map();
const dismissed = new Set();

/** The route of the Plan view with the seed of a candidate, as for a file. It writes nothing. */
function planHref(place, candidate) {
  const files = candidate.files.length > 0 ? ` (${candidate.files.join(', ')})` : '';
  const seed = {
    file: `${place}${files}`,
    issues: [candidate.title, candidate.problem, candidate.solution].filter(Boolean).join('\n'),
    skill: SKILL,
  };
  return `#plan?${new URLSearchParams(seed)}`;
}

async function ask({ part, area, branch }) {
  const response = await fetch('/codebase/review', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ part, ...(area && { area }), ...(branch && { branch }) }),
  });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.error);
  }
  return body;
}

function candidateCard(place, candidate, dismiss) {
  const button = h('button', { type: 'button' }, 'Dismiss');
  button.addEventListener('click', dismiss);
  const rows = [
    ['Files', candidate.files.join(', ')],
    ['Problem', candidate.problem],
    ['Solution', candidate.solution],
    ['Benefits', candidate.benefits],
    ['Before', candidate.before],
    ['After', candidate.after],
  ];
  return h(
    'article',
    { class: 'cb-candidate', 'aria-label': candidate.title },
    h('h4', {}, candidate.title),
    h('p', { class: 'cb-flags' }, h('span', {}, candidate.strength)),
    candidate.adr ? h('p', { class: 'cb-around' }, `Contradicts ${candidate.adr}`) : null,
    ...rows.map(([label, value]) => h('p', {}, h('strong', {}, `${label}: `), value)),
    h('p', {}, h('a', { class: 'button cb-fix', href: planHref(place, candidate) }, 'Plan a fix'), ' ', button),
  );
}

function answerNodes(place, answer, redraw) {
  const shown = answer.candidates.filter((one) => !dismissed.has(JSON.stringify([place, one.title])));
  const cards = shown.map((one) =>
    candidateCard(place, one, () => {
      dismissed.add(JSON.stringify([place, one.title]));
      redraw();
    }),
  );
  return [
    h('p', {}, `Cost $${answer.cost.toFixed(3)}${answer.cached ? ' (kept answer, no new run)' : ''}`),
    h(
      'details',
      {},
      h('summary', {}, `Files read: ${answer.read.length}`),
      h('ul', {}, ...answer.read.map((file) => h('li', {}, file))),
    ),
    ...(cards.length > 0 ? cards : [h('p', {}, 'No candidate.')]),
  ];
}

/**
 * The Review section of the panel of the place `{ part, area? }`.
 * @param {{ part: string, area?: string | null, branch?: string | null }} target the place, in the snapshot of
 *   `branch` (the checked-out one with none)
 */
export function reviewSection(target) {
  const place = target.area ? `${target.part} › ${target.area}` : target.part;
  // Each branch has its own answers: its files may differ.
  const key = target.branch ? `${target.branch}: ${place}` : place;
  const button = h('button', { type: 'button' }, 'Review');
  const out = h('div', { 'aria-live': 'polite' });
  const redraw = () => {
    const answer = answers.get(key);
    out.replaceChildren(...(answer ? answerNodes(place, answer, redraw) : []));
  };
  button.addEventListener('click', async () => {
    button.disabled = true;
    out.replaceChildren(h('p', {}, 'Reviewing…'));
    try {
      answers.set(key, await ask(target));
      redraw();
    } catch (error) {
      out.replaceChildren(h('p', { role: 'alert' }, failureOf(error)));
    }
    button.disabled = false;
  });
  redraw();
  return h('section', {}, h('h3', {}, `Agent review of ${place}`), button, out);
}
