import { h, redrawn } from '../../shell/dom.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { acts, button, facts, heading, lead, minutes, money, plural } from './start-parts.mjs';
import { repairWelcome } from './start-repair.mjs';
import { stageOf } from './start-stages.mjs';
import { laterSetup } from '../../shell/setup-note.mjs';

const POLL_MS = 1500;
const state = {
  root: null,
  data: null,
  about: null,
  told: null,
  look: null,
  welcomed: false,
  busy: false,
  error: null,
  drawn: null,
  timer: null,
  el: null,
  nav: null,
  model: null,
};

async function jsonAt(path, body) {
  const sent = body
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    : { cache: 'no-store' };
  const response = await fetch(path, sent);
  const answer = await response.json();
  if (!response.ok) {
    throw new Error(answer.error);
  }
  return answer;
}

const shown = () => state.el?.isConnected && state.el.dataset.view === 'start';

const working = () =>
  state.data?.run || state.data?.trying || state.data?.steps.some((step) => step.state === 'running');

function plan() {
  clearTimeout(state.timer);
  if (shown() && working()) {
    state.timer = setTimeout(() => void refresh(), POLL_MS);
  }
}

async function refresh() {
  try {
    state.data = await jsonAt('/setup');
    if (state.error?.read) {
      state.error = null;
    }
  } catch (error) {
    state.error = { words: failureOf(error), read: true };
  }
  draw();
  plan();
}

async function send(body) {
  state.busy = true;
  state.error = null;
  draw();
  try {
    state.data = await jsonAt('/setup', body);
    state.look = null;
  } catch (error) {
    state.error = { words: failureOf(error) };
  }
  state.busy = false;
  draw();
  plan();
}

async function planIdea(idea) {
  state.busy = true;
  draw();
  try {
    const made = await jsonAt('/plan', { idea });
    await jsonAt('/setup', { act: 'finish' });
    state.busy = false;
    state.nav.go(made?.id ? `#plan/${made.id}` : '#plan');
  } catch (error) {
    state.busy = false;
    state.error = { words: failureOf(error) };
    draw();
  }
}

async function leaveFor(act, hash) {
  await send({ act });
  if (!state.error) {
    state.nav.go(hash);
  }
}

const nameNow = () => {
  const own = state.about?.name;
  const folder =
    String(state.root ?? '')
      .split(/[\\/]/u)
      .findLast(Boolean) ?? 'this repo';
  return own || folder;
};

function readAbout() {
  if (state.about) {
    return;
  }
  state.about = {};
  jsonAt('/passport').then(
    (answer) => {
      state.about = answer;
      draw();
    },
    () => {},
  );
}

function welcome() {
  const { about, data } = state;
  const made = about?.madeOf;
  const empty = data.files === 0;
  const [top] = made?.languages ?? [];
  const begin = button(
    'Set it up',
    () => {
      state.welcomed = true;
      draw();
    },
    { primary: true, act: 'begin' },
  );
  const around = button('Look around first', () => void leaveFor('later', '#home'), {
    quiet: true,
    busy: state.busy,
    act: 'later',
  });
  return h(
    'section',
    { class: 'su-welcome' },
    h('img', { src: '/v2/shell/logos/delamain.svg', alt: '' }),
    heading(empty ? `Welcome. ${nameNow()} is a blank page.` : `Welcome. This is ${nameNow()}.`),
    about?.about ? lead(about.about) : null,
    empty
      ? null
      : facts(
          typeof about?.kind === 'string' ? about.kind : null,
          plural(data.files, 'source file'),
          top ? `${top.name} ${Math.round((top.share ?? 0) * 100)} %` : null,
          made?.licence ?? null,
        ),
    lead(
      empty
        ? 'A few short steps, then you say what to build. Nothing is written until you choose who sees it.'
        : 'First Delamain learns this repo, then it builds in it. Short steps, one at a time: you see each result before the next step starts, and none of your code changes.',
    ),
    acts(begin, around),
  );
}

const offered = (data) => data?.repair && !data.repair.active;

function againWelcome() {
  const { data, busy, model, nav, error } = state;
  if (data.repair.reading) {
    return h('section', { class: 'su-welcome' }, waiting('Reading Health…'));
  }
  const later = () => {
    laterSetup(model);
    nav.go('#home');
  };
  return h(
    'section',
    { class: 'su-welcome', 'data-again': '' },
    h('img', { src: '/v2/shell/logos/delamain.svg', alt: '' }),
    error ? h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, error.words) : null,
    ...repairWelcome({
      data,
      busy,
      later,
      start: () => void send({ act: 'repair' }),
      prompt: model?.health?.setup,
      draft: nav.draft,
    }),
  );
}

const DOTS = { done: '✓', skipped: '–', failed: '!' };

function sideStep(step, n) {
  const { data } = state;
  const now = n === data.at;
  const passed = step.state === 'done' || step.state === 'skipped';
  const guess = data.repair?.active && !step.anew ? null : data.estimates[step.id];
  let end = '';
  if (step.state === 'done' && step.ms >= 1000) {
    end = minutes(step.ms);
  } else if (step.state === 'review' && step.costUsd > 0) {
    end = `${minutes(step.ms)} · ${money(step.costUsd)}`;
  } else if (!passed && guess && data.files > 0) {
    end = `~ ${guess.minutes} min · ${money(guess.usd)}`;
  }
  const words = passed && step.result ? step.result : (step.why ?? step.what);
  const row = h(
    'button',
    { type: 'button', disabled: !passed && !now, 'aria-current': step.id === lookedAt().id ? 'step' : null },
    h('span', { class: 'su-dot', 'aria-hidden': 'true' }, DOTS[step.state] ?? String(n + 1)),
    h('b', {}, step.name),
    h('small', { class: 'su-end' }, end),
    h('span', { class: 'su-what' }, words),
  );
  row.addEventListener('click', () => {
    state.look = now ? null : step.id;
    draw();
  });
  return h('li', { 'data-state': now && !passed ? 'now' : step.state, 'data-step': step.id }, row);
}

const lookedAt = () => state.data.steps.find((step) => step.id === state.look) ?? state.data.steps[state.data.at];

function modeButton(mode, words, title) {
  const el = h(
    'button',
    { type: 'button', title, 'aria-pressed': String(state.data.mode === mode), 'data-mode': mode },
    words,
  );
  el.addEventListener('click', () => void send({ act: 'mode', mode }));
  return el;
}

const modes = () =>
  h(
    'div',
    { class: 'seg su-mode', role: 'group', 'aria-label': 'How it goes on' },
    modeButton('stop', 'Stop at each step', 'You say yes to each result before the next step starts'),
    modeButton('all', 'Run them all', 'Says yes for you, and stops only for the board'),
  );

function repairsLeft({ left, skipped, total }) {
  if (left > 0) {
    return `${left} of ${plural(total, 'repair')} left`;
  }
  return skipped > 0 ? `${skipped} of ${plural(total, 'repair')} skipped` : 'Nothing left to repair';
}

function sideHead(data) {
  return data.repair?.active
    ? [h('h1', {}, 'Repair the setup'), h('p', {}, repairsLeft(data.repair))]
    : [h('h1', {}, `Set up ${nameNow()}`), h('p', {}, `Step ${data.at + 1} of ${data.steps.length}`)];
}

function side() {
  const { data } = state;
  return h(
    'aside',
    { class: 'su-side', 'aria-label': 'Steps' },
    h('header', {}, ...sideHead(data)),
    h('ol', {}, ...data.steps.map(sideStep)),
    h(
      'footer',
      {},
      data.steps[0].state === 'done' ? modes() : null,
      h('p', { class: 'su-small' }, 'You can stop and come back. Steps can be skipped, not lost.'),
    ),
  );
}

const waiting = (words) => h('p', { class: 'su-wait', role: 'status' }, h('span', { class: 'spinner' }), words);

function contents() {
  const { data, error } = state;
  if (!data) {
    const words = error
      ? h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, error.words)
      : waiting('Reading the repo…');
    return [h('section', { class: 'su-welcome' }, words)];
  }
  if (offered(data)) {
    return [againWelcome()];
  }
  if (!data.started && !state.welcomed) {
    return [welcome()];
  }
  const step = lookedAt();
  const context = {
    data,
    step,
    looking: state.look !== null,
    name: nameNow(),
    busy: state.busy,
    error: state.error?.words,
    nav: state.nav,
    model: state.model,
    now: Date.now(),
    send,
    refresh,
    redraw: () => draw(true),
    plan: planIdea,
    finish: async () => leaveFor('finish', '#home'),
    back: () => {
      state.look = null;
      draw();
    },
  };
  const problem =
    state.error && step.id !== 'build'
      ? h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, state.error.words)
      : null;
  return [
    side(),
    h('div', { class: 'su-stage', 'data-step': step.id, 'data-state': step.state }, problem, ...stageOf(context)),
  ];
}

const seenNow = () => {
  const { data, about, look, welcomed, busy, error } = state;
  const tick = working() ? Math.floor(Date.now() / POLL_MS) : 0;
  return JSON.stringify([
    data,
    state.model?.health?.left,
    about?.name,
    about?.about,
    look,
    welcomed,
    busy,
    error,
    tick,
  ]);
};

const isAlone = () => offered(state.data) || !(state.data?.started || state.welcomed);

function draw(forced = false) {
  if (!shown()) {
    return;
  }
  const seen = seenNow();
  const root = state.el.querySelector(':scope > .su');
  if (!forced && root && state.drawn === seen) {
    return;
  }
  state.drawn = seen;
  const keep = root?.querySelector('.su-stage');
  const top = keep?.scrollTop ?? 0;
  const at = keep?.dataset.step;
  const next = h('div', { class: 'su', 'data-alone': isAlone() ? 'true' : null }, ...contents());
  redrawn(state.el, next);
  const stage = next.querySelector('.su-stage');
  if (stage && stage.dataset.step === at) {
    stage.scrollTop = top;
  }
}

export function render(el, model, nav) {
  const root = model?.webui.root ?? null;
  if (root && state.root !== root) {
    Object.assign(state, { root, data: null, about: null, look: null, welcomed: false });
  }
  Object.assign(state, { el, nav, model });
  const told = JSON.stringify([model?.webui.setup, model?.webui.repair]);
  const stale = state.told !== told || !state.data || !el.querySelector(':scope > .su');
  state.told = told;
  draw();
  if (model && stale) {
    readAbout();
    void refresh();
  }
}
