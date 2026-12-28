import { h } from '../../shell/dom.mjs';
import { petAsk, petInline } from '../../shell/pet.mjs';
import { petOpen, petShows } from '../../shell/pet-ask.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { homeContext } from './home-context.mjs';
import { AXES, briefOf, isFresh } from './home-status.mjs';
import { inboxCount } from '../../shell/status.mjs';
import { failureOf, refusalWords } from '../../shell/failure.mjs';
import { branchQuery, viewedBranch } from '../../shell/branch-menu.mjs';
import { homePlans } from './home-plans.mjs';
import { fill } from '../../shell/plan-orbs.mjs';
import { byNeed, plansNow, plansRead } from '../../shell/plan-feed.mjs';
import { chip, liveTick, passportPanel, supportBadge, targetRows } from './passport-sheet.mjs';
import { openRepoMenu } from '../../shell/repo-menu.mjs';

const CHIP_MAX = 5;
const STARTERS = {
  fresh: ['What is Delamain?', 'How do I start with this repo?', 'Take me on a tour'],
  known: ['What should I do next?', 'What is going on right now?', 'Explain this repo', 'Take me on a tour'],
};

const state = {
  nav: null,
  model: null,
  passport: null,
  passportError: null,
  reading: { starting: false, error: null },
  job: null,
  jobKey: '',
  watching: false,
  ticker: null,
  refs: {},
  more: { at: null, data: null, error: null },
  sizeMode: 'code',
  head: undefined,
  frame: null,
  open: false,
  sheet: null,
};

const redraw = () => state.nav?.redraw?.();
const drafts = () => (plansRead() ? plansNow().length : null);

async function getJson(url) {
  const response = await fetch(url);
  const body = await response.json();
  if (!response.ok) {
    throw new Error(refusalWords(body.error));
  }
  return body;
}

function read(model) {
  const viewed = viewedBranch(model?.webui?.head);
  const at = `${viewed.query ?? ''}@${viewed.sha}`;
  if (state.head !== at) {
    if (state.head?.split('@')[0] !== at.split('@')[0]) {
      state.passport = null;
    }
    state.head = at;
    getJson(`/passport${branchQuery(viewed)}`).then(
      (passport) => {
        if (state.head !== at) {
          return;
        }
        state.passport = passport;
        state.passportError = null;
        redraw();
      },
      (error) => {
        state.passportError = failureOf(error);
        redraw();
      },
    );
  }
}

const passportJob = (list) =>
  list
    .filter((job) => job.kind === 'passport')
    .toSorted((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0] ?? null;

const isLive = () => state.reading.starting || state.job?.status === 'running';

function tick() {
  clearInterval(state.ticker);
  state.ticker = isLive() ? setInterval(() => liveTick(state.job, state.refs), 1000) : null;
}

function watchJobs(nav) {
  if (state.watching || !nav?.jobs) {
    return;
  }
  state.watching = true;
  nav.jobs.on((list) => {
    const was = isLive();
    const job = passportJob(list);
    state.job = job;
    if (job?.status === 'running') {
      state.reading.starting = false;
    }
    const key = `${job?.id}:${job?.status}`;
    if (was && !isLive()) {
      state.head = undefined;
    }
    if (key !== state.jobKey) {
      state.jobKey = key;
      tick();
      redraw();
      return;
    }
    liveTick(job, state.refs);
  });
  state.job = passportJob(nav.jobs.list());
  state.jobKey = `${state.job?.id}:${state.job?.status}`;
  tick();
}

async function readWithModel() {
  if (isLive()) {
    return;
  }
  state.reading = { starting: true, error: null };
  tick();
  redraw();
  try {
    const response = await fetch('/passport/model', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    const body = await response.json();
    if (!response.ok) {
      throw new Error(refusalWords(body.error));
    }
    state.nav?.jobs?.kick();
  } catch (error) {
    state.reading = { starting: false, error: failureOf(error) };
    tick();
    redraw();
  }
}

async function stopReading(id) {
  await state.nav?.jobs?.stop(id);
}

function readMore() {
  const viewed = viewedBranch(state.model?.webui?.head);
  const at = `${viewed.query ?? ''}@${viewed.sha}`;
  if (state.more.at === at) {
    return;
  }
  state.more = { at, data: null, error: null };
  getJson(`/passport/more${branchQuery(viewed)}`).then(
    (data) => {
      if (state.more.at === at) {
        state.more = { at, data, error: null };
        redraw();
      }
    },
    (error) => {
      if (state.more.at === at) {
        state.more = { at, data: null, error: failureOf(error) };
        redraw();
      }
    },
  );
}

const nameOf = (model) => state.passport?.name ?? model?.webui?.repo?.split('/').at(-1) ?? 'this repo';

function mark() {
  const svg = document.querySelector('#brand .brand-mark')?.cloneNode(true);
  svg?.setAttribute('class', 'brand-mark home-mark');
  return svg ?? null;
}

function hero(model, fresh) {
  const name = h(
    'button',
    { type: 'button', class: 'home-repo', 'aria-haspopup': 'dialog', title: 'Switch repo' },
    nameOf(model),
  );
  name.addEventListener('click', () => openRepoMenu(name));
  const title = fresh ? ['Welcome. This is ', name, '.'] : ['What next for ', name, '?'];
  return h('header', { class: 'home-hero' }, mark(), h('h1', {}, h('span', { class: 'sr-only' }, 'Home. '), ...title));
}

const sentence = (text) => /^.*?[.!?](?=\s|$)/su.exec(text)?.[0] ?? text;

function togglePassport() {
  state.open = !state.open;
  redraw();
}

function passLine() {
  const { passport, passportError } = state;
  if (!passport) {
    const words = passportError ? `Delamain cannot read the passport: ${passportError}` : 'Reading the repo…';
    return h('p', { class: 'home-pass', role: 'status' }, words);
  }
  const values = targetRows(passport.targets)
    .filter((row) => row.id === 'devices' || row.id === 'runs')
    .flatMap((row) => row.values);
  const open = h(
    'button',
    {
      type: 'button',
      class: 'ghost home-pass-open',
      'aria-haspopup': 'dialog',
      'aria-expanded': String(state.open),
      'data-live': isLive() ? '' : null,
      title: isLive() ? 'A model is reading the repo' : null,
    },
    'Passport',
  );
  open.addEventListener('click', togglePassport);
  return h(
    'div',
    { class: 'home-pass' },
    passport.about ? h('p', {}, sentence(passport.about)) : null,
    h(
      'div',
      { class: 'home-chips' },
      h('span', { class: 'home-kind' }, passport.kind),
      supportBadge(passport.support),
      ...values.slice(0, CHIP_MAX).map((value) => chip(value)),
      open,
    ),
  );
}

const AXIS_NAME = new Map(AXES.map((a) => [a.view, a.name]));

function chatWaits({ text, detail, chat }) {
  const answer = h('button', { type: 'button', class: 'primary' }, 'Answer');
  answer.addEventListener('click', () => {
    petOpen(chat);
    redraw();
  });
  return h(
    'div',
    { class: 'home-waits', role: 'status' },
    h('div', {}, h('b', {}, text), h('span', {}, detail)),
    answer,
  );
}

function brief(model) {
  const said = briefOf(model, { drafts: drafts(), shown: petShows });
  if (said?.chat) {
    return chatWaits(said);
  }
  if (!said || said.view === 'inbox') {
    return null;
  }
  return h(
    'p',
    { class: 'home-brief' },
    said.pull ? h('a', { href: said.hash }, said.pull) : null,
    said.text,
    said.view && !said.pull ? ' ' : null,
    said.view && !said.pull ? h('a', { href: `#${said.view}` }, `Open ${AXIS_NAME.get(said.view)}`) : null,
  );
}

function frame() {
  if (!state.frame) {
    const top = h('div', { class: 'home-top' });
    const pet = h('div', { class: 'home-pet' });
    const bottom = h('div', { class: 'home-bottom' });
    state.frame = {
      top,
      pet,
      bottom,
      root: h('section', { class: 'home' }, h('div', { class: 'home-col' }, top, pet, bottom)),
    };
  }
  return state.frame;
}

function starters(model, fresh) {
  const waiting = inboxCount(model) - (model.inbox ?? []).filter((item) => item.kind === 'chat').length;
  const inbox =
    waiting > 0
      ? h(
          'a',
          { class: 'button home-starter home-starter-inbox', href: '#inbox' },
          waiting === 1 ? 'One thing waits for you' : `${waiting} things wait for you`,
        )
      : null;
  const pills = (fresh ? STARTERS.fresh : STARTERS.known).map((words) => {
    const pill = h('button', { type: 'button', class: 'home-starter' }, words);
    pill.addEventListener('click', () => petAsk(words));
    return pill;
  });
  return h('div', { class: 'home-starters' }, inbox, ...pills);
}

function sheet() {
  if (state.sheet) {
    return state.sheet;
  }
  const dialog = h('dialog', { class: 'home-sheet', 'aria-label': 'Passport' });
  dialog.addEventListener('close', () => {
    if (state.open) {
      state.open = false;
      redraw();
    }
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      dialog.close();
    }
  });
  globalThis.addEventListener?.('hashchange', () => {
    if (dialog.open) {
      dialog.close();
    }
  });
  document.body.append(dialog);
  state.sheet = dialog;
  return dialog;
}

function drawPassport() {
  const open = state.open && Boolean(state.passport);
  if (!open && !state.sheet) {
    return;
  }
  const dialog = sheet();
  if (!open) {
    if (dialog.open) {
      dialog.close();
    }
    dialog.replaceChildren();
    return;
  }
  readMore();
  const body = dialog.querySelector('.home-passport');
  const scrolled = body?.scrollTop ?? 0;
  const every = dialog.querySelector('.home-every')?.open ?? false;
  const panel = passportPanel(
    {
      passport: state.passport,
      more: state.more,
      live: isLive(),
      job: state.job,
      error: state.reading.error,
      own: !viewedBranch(state.model?.webui?.head).query,
      mode: state.sizeMode,
      onMode: (mode) => {
        state.sizeMode = mode;
        redraw();
      },
      onClose: togglePassport,
      onRead: () => void readWithModel(),
      onStop: (id) => void stopReading(id),
    },
    state.refs,
  );
  dialog.replaceChildren(panel);
  const details = panel.querySelector('.home-every');
  if (details) {
    details.open = every;
  }
  panel.scrollTop = scrolled;
  if (!dialog.open) {
    dialog.showModal();
  }
}

export function render(el, model, nav) {
  state.nav = nav;
  state.model = model;
  watchJobs(nav);
  if (!model) {
    el.replaceChildren(h('div', { class: 'empty' }, h('h1', {}, 'Opening the repo…')));
    return;
  }
  read(model);
  const fresh = isFresh(model, { drafts: drafts() });
  petSees('home', homeContext(model, { name: nameOf(model), drafts: drafts(), plans: byNeed(plansNow()) }));
  const { top, pet, bottom, root } = frame();
  top.replaceChildren(hero(model, fresh), passLine(), brief(model) ?? '');
  const asks = starters(model, fresh);
  const was = bottom.querySelector(':scope > .home-starters');
  if (was) {
    was.replaceWith(asks);
  }
  fill(bottom, [asks, ...homePlans()]);
  if (root.parentNode !== el) {
    el.replaceChildren(root);
  }
  petInline(pet);
  drawPassport();
}
