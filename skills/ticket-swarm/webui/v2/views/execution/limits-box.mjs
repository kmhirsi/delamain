import { h, icon } from '../../shell/dom.mjs';
import { crowdOf, stepButton } from '../feature/limits.mjs';
import { askedOf, askFor } from './limit-asks.mjs';

const boxes = new WeakMap();
const AGENTS = { mark: 'helpers', words: 'Agents' };
const TESTS = { mark: 'gauge', words: 'Test runs' };

const busyNote = (busy, words) => (busy > 0 ? { words: `${busy} ${words}` } : null);

const testsBody = (args) => ({ key: null, action: 'testSlots', args });

const awayNote = (places) =>
  places > 0
    ? { words: `+${places} on machines`, title: 'This number is for this PC. The test machines have their own.' }
    : null;

export function repoLimits({ limits, webui }) {
  if (!limits?.agents) {
    return [];
  }
  const { agents, tests } = limits;
  const crowdNote = (gates) => {
    const title = crowdOf({ gates, files: tests.files.now, cpus: tests.cpus });
    return title ? { words: 'Too many for this PC', tone: 'amber', title } : null;
  };
  return [
    {
      ...AGENTS,
      id: 'agents',
      of: 'for all features',
      title: 'The most agents at work at once, all features together. Fewer stops no agent: it finishes first.',
      have: agents,
      note: () => busyNote(agents.busy, 'at work'),
      body: (k) => ({ key: null, action: 'agentSlots', args: { k } }),
    },
    {
      ...TESTS,
      id: 'tests',
      of: 'for all features',
      title: 'The most tickets that run their tests at once, all features together.',
      have: tests.gates,
      note: (gates) => awayNote(webui?.machines?.places) ?? crowdNote(gates) ?? busyNote(tests.gates.busy, 'running'),
      body: (gates) => testsBody({ gates }),
    },
  ];
}

const capNote = (value, most) =>
  value > most ? { words: `${most} for all features`, tone: 'amber', title: 'The limit for all features wins.' } : null;

export function featureLimits({ feature }, { limits: all }) {
  const { n, limits } = feature;
  if (!limits || !all?.agents) {
    return [];
  }
  const { agents, tests } = limits;
  const most = { agents: all.agents.now, tests: all.tests.gates.now };
  const key = `p${n}`;
  return [
    {
      ...AGENTS,
      id: `agents-${n}`,
      of: `for #${n}`,
      title: 'The most agents at work at once in this feature. Fewer stops no agent: it finishes first.',
      have: agents,
      note: (k) => capNote(k, most.agents) ?? busyNote(agents.busy, 'at work'),
      body: (k) => ({ key, action: 'slots', args: { k } }),
    },
    {
      ...TESTS,
      id: `tests-${n}`,
      of: `for #${n}`,
      title: 'The most tickets of this feature that run their tests at once.',
      have: { ...tests, now: tests.now ?? most.tests },
      note: (k) => capNote(k, most.tests) ?? busyNote(tests.busy, 'running'),
      body: (gates) => testsBody({ gates, run: key }),
    },
  ];
}

export function steers({ feature, info, phase, publish }) {
  const away = info.kind === 'live' && !info.live;
  return Boolean(feature.n && feature.limits) && !phase && !publish && !away && feature.done < feature.total;
}

function controlOf({ mark, words }) {
  const at = { change: () => null };
  const less = stepButton('−', { click: () => at.change(-1) });
  const more = stepButton('+', { click: () => at.change(1) });
  const count = h('b', { 'aria-live': 'polite' });
  const note = h('small', {});
  const steps = h('span', { class: 'stepper' }, less, count, more);
  return {
    at,
    less,
    more,
    count,
    note,
    steps,
    el: h('span', { class: 'ex-limit' }, icon(mark), h('span', {}, words), steps, note),
  };
}

function drawControl(control, limit, again) {
  const { at, less, more, count, note, steps, el } = control;
  const { id, words, of, title, have, body } = limit;
  const { value, busy, error } = askedOf(id, have);
  const said = limit.note(value);
  at.change = (by) => void askFor(id, value + by, { body: body(value + by), again });
  for (const [button, end, off] of [
    [less, 'one less', value <= 1],
    [more, 'one more', value >= have.max],
  ]) {
    button.setAttribute('aria-label', `${words} ${of}: ${end}`);
    button.disabled = off;
  }
  count.textContent = String(value);
  steps.dataset.busy = String(busy);
  el.title = said?.title ? `${title} ${said.title}` : title;
  el.dataset.tone = said?.tone ?? '';
  note.textContent = said?.words ?? '';
  note.hidden = !said;
  return error;
}

function boxFor(host, limits, caption) {
  if (!boxes.has(host)) {
    const controls = limits.map(controlOf);
    const refused = h('p', { class: 'ex-refused', role: 'alert', hidden: true });
    host.replaceChildren(
      ...[
        caption ? h('span', { class: 'ex-limits-of' }, caption) : null,
        ...controls.map(({ el }) => el),
        refused,
      ].filter(Boolean),
    );
    boxes.set(host, { controls, refused });
  }
  return boxes.get(host);
}

export function drawLimits(host, limits, { caption = null, again }) {
  host.hidden = limits.length === 0;
  if (host.hidden) {
    return;
  }
  const { controls, refused } = boxFor(host, limits, caption);
  const errors = limits.map((limit, i) => drawControl(controls[i], limit, again)).filter(Boolean);
  refused.hidden = errors.length === 0;
  refused.textContent = errors.join(' ');
}
