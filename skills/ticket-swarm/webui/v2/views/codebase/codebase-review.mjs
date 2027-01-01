import { h } from '../../shell/dom.mjs';
import { failureOf } from '../../shell/failure.mjs';

const SKILL = 'improve-codebase-architecture';

const answers = new Map();
const dismissed = new Set();
const running = new Set();
const failures = new Map();
const filesOpen = new Set();
const drawn = new Map();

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

function answerNodes({ place, key, answer, redraw }) {
  const shown = answer.candidates.filter((one) => !dismissed.has(JSON.stringify([place, one.title])));
  const cards = shown.map((one) =>
    candidateCard(place, one, () => {
      dismissed.add(JSON.stringify([place, one.title]));
      redraw();
    }),
  );
  const files = h(
    'details',
    { open: filesOpen.has(key) },
    h('summary', {}, `Files read: ${answer.read.length}`),
    h('ul', {}, ...answer.read.map((file) => h('li', {}, file))),
  );
  files.addEventListener('toggle', () => {
    filesOpen[files.open ? 'add' : 'delete'](key);
  });
  return [
    h('p', {}, `Cost $${answer.cost.toFixed(3)}${answer.cached ? ' (kept answer, no new run)' : ''}`),
    files,
    ...(cards.length > 0 ? cards : [h('p', {}, 'No candidate.')]),
  ];
}

export function reviewSection(target) {
  const place = target.area ? `${target.part} › ${target.area}` : target.part;
  const key = target.branch ? `${target.branch}: ${place}` : place;
  const button = h('button', { type: 'button' }, 'Review');
  const out = h('div', { 'aria-live': 'polite' });
  const nodes = () => {
    if (running.has(key)) {
      return [h('p', {}, 'Reviewing…')];
    }
    if (failures.has(key)) {
      return [h('p', { role: 'alert' }, failures.get(key))];
    }
    const answer = answers.get(key);
    return answer ? answerNodes({ place, key, answer, redraw }) : [];
  };
  function redraw() {
    button.disabled = running.has(key);
    out.replaceChildren(...nodes());
  }
  button.addEventListener('click', async () => {
    running.add(key);
    failures.delete(key);
    redraw();
    try {
      answers.set(key, await ask(target));
    } catch (error) {
      failures.set(key, failureOf(error));
    }
    running.delete(key);
    drawn.get(key)();
  });
  drawn.set(key, redraw);
  redraw();
  return h('section', {}, h('h3', {}, `Agent review of ${place}`), button, out);
}
