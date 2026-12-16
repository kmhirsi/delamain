// The Home view of Web UI v2, the first page of an opened repo: one sentence on what the repo is with its targets
// (the passport), one message on what matters now, a chat box to ask an agent about Delamain, the repo and the next
// step, and one read-only tile per view with its state. Nothing is managed here: each tile opens its view.
import { h, icon } from '../../shell/dom.mjs';
import { renderMarkdown } from '../../shell/markdown.mjs';
import { providerBadge } from '../../shell/status.mjs';
import { AXES, briefOf, contextLines, isFresh, tilesOf } from './home-status.mjs';
import { failureOf, refusalWords } from '../../shell/failure.mjs';
import { stateMark } from '../../shell/marks.mjs';
import { branchQuery, viewedBranch } from '../../shell/branch-menu.mjs';
import { INK_LOGOS, LANGUAGE_LOGOS, logoFile, targetPicture } from './home-logos.mjs';

const STORE = 'webui.home.chat';
/** The most target chips of the passport line; the panel has them all. */
const CHIP_MAX = 5;
/** The tone and icon of each support level of a repo (docs/STACKS.md). */
const SUPPORT = {
  supported: { tone: 'green', icon: 'pass', label: 'Supported' },
  best: { tone: 'amber', icon: 'need', label: 'Best effort' },
  unsupported: { tone: 'red', icon: 'died', label: 'Unsupported' },
};
const GATE_NAMES = {
  format: 'Format',
  lint: 'Lint',
  types: 'Types',
  tests: 'Tests',
  coverage: 'Coverage',
  security: 'Security',
};
const PROOF = { ci: 'Tested in CI', declared: 'Declared in a file', inferred: 'Inferred from a file' };
const STARTERS = {
  fresh: ['What is Delamain?', 'How do I start with this repo?', 'Take me on a tour'],
  known: ['What should I do next?', 'What is going on right now?', 'Explain this repo', 'Take me on a tour'],
};

/** The chat of the page: the session of the agent, the messages, and whether a turn runs. */
function storedChat() {
  try {
    const { id = null, messages = [] } = JSON.parse(sessionStorage.getItem(STORE)) ?? {};
    return { id: typeof id === 'string' ? id : null, messages: Array.isArray(messages) ? messages : [] };
  } catch {
    return { id: null, messages: [] };
  }
}

/**
 * `passport` is null until read; `drafts` the count of plan drafts, null until read; `head` the commit the passport
 * was read at; `box` the chat box, kept over the draws so that a typed text stays.
 */
const state = {
  nav: null,
  model: null,
  passport: null,
  passportError: null,
  head: undefined,
  drafts: null,
  asked: false,
  chat: { ...storedChat(), busy: false, error: null },
  box: null,
  open: false,
  shown: false,
};

const redraw = () => state.nav?.redraw?.();

function keepChat() {
  const { id, messages } = state.chat;
  try {
    sessionStorage.setItem(STORE, JSON.stringify({ id, messages }));
  } catch {
    // A full or blocked store only loses the chat on a reload.
  }
}

async function getJson(url) {
  const response = await fetch(url);
  const body = await response.json();
  if (!response.ok) {
    throw new Error(refusalWords(body.error));
  }
  return body;
}

/**
 * Reads the passport of the viewed branch, again when it is another branch or at another commit, and once the drafts
 * of the Planning view.
 */
function read(model) {
  const viewed = viewedBranch(model?.webui?.head);
  const at = `${viewed.query ?? ''}@${viewed.sha}`;
  if (state.head !== at) {
    // Another branch: its passport is not the one shown, so the line waits for it.
    if (state.head?.split('@')[0] !== at.split('@')[0]) {
      state.passport = null;
    }
    state.head = at;
    getJson(`/passport${branchQuery(viewed)}`).then(
      (passport) => {
        // A late answer of a branch no longer viewed is dropped.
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
  if (!state.asked) {
    state.asked = true;
    getJson('/plan').then(
      ({ sessions = [] }) => {
        state.drafts = sessions.filter((s) => !s.published).length;
        redraw();
      },
      () => {
        state.drafts = 0;
      },
    );
  }
}

/** Sends `text` to the agent: the answer, or the refusal, shows as the next message. */
async function send(text) {
  const { chat } = state;
  const message = text.trim();
  if (!message || chat.busy) {
    return;
  }
  chat.messages.push({ who: 'you', text: message });
  chat.busy = true;
  chat.error = null;
  redraw();
  try {
    const response = await fetch('/home/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...(chat.id && { id: chat.id }),
        message,
        context: contextLines(state.model, { drafts: state.drafts }),
      }),
    });
    const body = await response.json();
    if (!response.ok) {
      throw new Error(body.error ?? 'The agent did not answer.');
    }
    chat.id = body.id ?? chat.id;
    chat.messages.push({ who: 'agent', text: body.reply, shown: body.shown ?? [] });
  } catch (error) {
    chat.error = failureOf(error);
  }
  chat.busy = false;
  keepChat();
  redraw();
}

function newChat() {
  state.chat = { id: null, messages: [], busy: false, error: null };
  keepChat();
  redraw();
}

const nameOf = (model) => state.passport?.name ?? model?.webui?.repo?.split('/').at(-1) ?? 'this repo';

/** The mark of the title bar, large. */
function mark() {
  const svg = document.querySelector('#brand .brand-mark')?.cloneNode(true);
  svg?.setAttribute('class', 'brand-mark home-mark');
  return svg ?? null;
}

function hero(model, fresh) {
  // The name opens the menu of the title bar: the repos that were opened, and a folder to open.
  const name = h(
    'button',
    { type: 'button', class: 'home-repo', popovertarget: 'repo-menu', title: 'Switch repo' },
    nameOf(model),
  );
  const title = fresh ? ['Welcome. This is ', name, '.'] : ['What next for ', name, '?'];
  // A screen reader hears which page this is: the visible title is a question.
  return h('header', { class: 'home-hero' }, mark(), h('h1', {}, h('span', { class: 'sr-only' }, 'Home. '), ...title));
}

/** The first sentence of `text`. */
const sentence = (text) => /^.*?[.!?](?=\s|$)/su.exec(text)?.[0] ?? text;

/**
 * A logo of `logos/`, the size of a line of text; it is decoration, the words beside it say what it is. A logo in black
 * alone is a mask filled with the colour of the text, so it shows in the dark theme too.
 */
const logo = (file) =>
  INK_LOGOS.has(file)
    ? h('span', { class: 'home-logo home-ink', 'data-logo': file, 'aria-hidden': 'true' })
    : h('img', { class: 'home-logo', src: logoFile(file), alt: '', width: 16, height: 16 });

/** The picture of a target value: its platform logo, or the icon of its kind of device; none for the rest. */
function picture(value) {
  const found = targetPicture(value);
  if (found?.logo) {
    return logo(found.logo);
  }
  return found?.icon ? h('span', { class: 'home-glyph' }, icon(found.icon)) : null;
}

/** The logo of a language; none for a language devicon has no logo of. */
const languageLogo = (name) => (LANGUAGE_LOGOS[name] ? logo(LANGUAGE_LOGOS[name]) : null);

/** A target as a chip, green when a CI run tests it, with its picture and the mark of how it is known. */
const chip = ({ value, proof, source }) =>
  h(
    'span',
    {
      class: 'chip home-proof',
      'data-tone': proof === 'ci' ? 'green' : null,
      'data-proof': proof,
      title: `${PROOF[proof]}: ${source}`,
    },
    picture(value),
    value,
  );

/** The support level of the repo as a badge: its icon and label in its tone, with the reason on hover. */
const supportBadge = (support) =>
  support
    ? h(
        'span',
        { class: 'chip home-support-badge', 'data-tone': SUPPORT[support.level].tone, title: support.reason },
        icon(SUPPORT[support.level].icon),
        support.label,
      )
    : null;

const percent = (share) => `${Math.max(1, Math.round(share * 100))}%`;

/** A language of the repo: its logo, name and share, its support level, and the tool of each gate of its pack. */
function stackRow(row) {
  const { tone, label } = SUPPORT[row.level];
  let packWords = 'No standards pack yet';
  if (row.pack) {
    packWords = row.pack.verified ? `${row.pack.name} pack, verified` : `${row.pack.name} pack, not verified yet`;
  }
  const gates = row.pack
    ? h(
        'dl',
        { class: 'home-gates' },
        ...Object.entries(row.pack.tools).map(([gate, tool]) =>
          h('div', {}, h('dt', {}, GATE_NAMES[gate] ?? gate), h('dd', {}, tool)),
        ),
      )
    : null;
  return h(
    'li',
    { class: 'home-stack' },
    h(
      'div',
      { class: 'home-stack-head' },
      languageLogo(row.name),
      h('b', {}, row.name),
      h('span', { class: 'home-share' }, percent(row.share)),
      h('span', { class: 'chip', 'data-tone': tone }, label),
    ),
    h('p', { class: 'home-source' }, packWords),
    gates,
  );
}

/** What Delamain can check in the repo: the level and its reason, each language's pack, and what does not run. */
function supportSection(support) {
  if (!support) {
    return [];
  }
  const counted = support.languages.filter((row) => row.counted);
  const small = support.languages.filter((row) => !row.counted);
  const missing = support.notRunning.filter((item) => counted.some((row) => row.name === item.language));
  return [
    h('h3', {}, 'Support'),
    h(
      'p',
      { class: 'home-support', 'data-tone': SUPPORT[support.level].tone },
      icon(SUPPORT[support.level].icon),
      h('span', {}, h('b', {}, support.label), ' · ', support.reason),
    ),
    counted.length > 0 ? h('ul', { class: 'home-stacks' }, ...counted.map(stackRow)) : null,
    small.length > 0
      ? h(
          'p',
          { class: 'home-source' },
          `Under 10% of the code, not counted: ${small.map((row) => `${row.name} ${percent(row.share)}`).join(', ')}`,
        )
      : null,
    missing.length > 0 ? h('h4', {}, 'Checks that do not run') : null,
    missing.length > 0
      ? h(
          'ul',
          { class: 'home-missing' },
          ...missing.map((item) => h('li', {}, icon('skip'), h('span', {}, h('b', {}, item.language), ': ', item.why))),
        )
      : null,
    h('h4', {}, 'Checks of every repo'),
    h(
      'ul',
      { class: 'home-everywhere' },
      ...support.everywhere.map((check) =>
        h('li', {}, icon('pass'), h('span', {}, h('b', {}, check.name), ` · ${check.tool}`)),
      ),
    ),
  ];
}

function togglePassport() {
  state.open = !state.open;
  redraw();
}

/** The passport line: what the repo is in one sentence, where it runs, and the way to the whole passport. */
function passLine() {
  const { passport, passportError } = state;
  if (!passport) {
    const words = passportError ? `Delamain cannot read the passport: ${passportError}` : 'Reading the repo…';
    return h('p', { class: 'home-pass', role: 'status' }, words);
  }
  const about = passport.about ? sentence(passport.about) : 'This repo has no README paragraph yet.';
  const values = passport.targets
    .filter((row) => row.id === 'devices' || row.id === 'os' || row.id === 'runtime')
    .flatMap((row) => row.values);
  const open = h(
    'button',
    { type: 'button', class: 'ghost home-pass-open', 'aria-expanded': String(state.open) },
    'Passport',
  );
  open.addEventListener('click', togglePassport);
  return h(
    'div',
    { class: 'home-pass' },
    h('p', {}, h('span', { class: 'home-kind' }, passport.kind), ' ', supportBadge(passport.support), ' ', about),
    h('div', { class: 'home-chips' }, ...values.slice(0, CHIP_MAX).map(chip), open),
  );
}

const fact = (label, value) =>
  value === null || value === undefined || value === ''
    ? null
    : h('div', { class: 'home-fact' }, h('dt', {}, label), h('dd', {}, String(value)));

/** The whole passport, in the inspector: where the repo runs, each value with how it is known, and what it is made of. */
function passportPanel() {
  const { passport } = state;
  const { madeOf } = passport;
  const close = h('button', { type: 'button', class: 'ghost', 'aria-label': 'Close the passport' }, 'Close');
  close.addEventListener('click', togglePassport);
  const rows = passport.targets.map((row) =>
    h(
      'div',
      { class: 'home-target' },
      h('dt', {}, row.label),
      h(
        'dd',
        {},
        ...row.values.map((v) =>
          h('span', { class: 'home-value' }, chip(v), h('span', { class: 'home-source' }, `${v.proof} · ${v.source}`)),
        ),
      ),
    ),
  );
  const bar = h(
    'div',
    { class: 'home-langs', role: 'img', 'aria-label': 'Languages by share of the files' },
    ...madeOf.languages.map((l, i) => h('span', { 'data-i': String(i), style: `flex-grow:${l.share}` })),
  );
  const legend = h(
    'ul',
    { class: 'home-legend' },
    ...madeOf.languages.map((l, i) =>
      h('li', { 'data-i': String(i) }, languageLogo(l.name), `${l.name} ${percent(l.share)}`),
    ),
  );
  return h(
    'section',
    { class: 'home-passport', 'aria-label': 'Passport' },
    h(
      'header',
      {},
      h('h2', {}, passport.name),
      h('span', { class: 'home-kind' }, passport.kind),
      supportBadge(passport.support),
      close,
    ),
    passport.about ? h('p', { class: 'home-about' }, passport.about) : null,
    passport.aboutSource ? h('p', { class: 'home-source' }, `From ${passport.aboutSource}`) : null,
    h('h3', {}, 'Where it runs'),
    rows.length > 0 ? h('dl', {}, ...rows) : h('p', { class: 'home-source' }, 'No file of the repo names a target.'),
    h(
      'p',
      { class: 'home-proofs' },
      ...Object.entries(PROOF).map(([proof, words]) =>
        h('span', { class: 'chip home-proof', 'data-proof': proof }, words),
      ),
    ),
    ...supportSection(passport.support),
    h('h3', {}, 'Made of'),
    madeOf.languages.length > 0 ? bar : null,
    madeOf.languages.length > 0 ? legend : null,
    h(
      'dl',
      { class: 'home-facts' },
      fact('Files', madeOf.files),
      fact('Commits', madeOf.commits),
      fact('People', madeOf.people),
      fact('Since', madeOf.since),
      fact('Licence', madeOf.licence),
    ),
  );
}

const AXIS_NAME = new Map(AXES.map((a) => [a.view, a.name]));

/** The card of a view the agent pointed at: its name, the reason, and the way there. */
const shownCard = ({ view, why }) =>
  h('a', { class: 'card', href: `#${view}` }, h('b', {}, AXIS_NAME.get(view) ?? view), h('span', {}, why));

function messageEl({ who, text, shown = [] }) {
  const body = who === 'agent' ? renderMarkdown(text) : [h('p', {}, text)];
  return h(
    'div',
    { class: 'home-said', 'data-who': who },
    h('span', { class: 'home-who' }, who === 'agent' ? 'Delamain' : 'You'),
    h('div', { class: 'home-text' }, ...body),
    shown.length > 0 ? h('div', { class: 'home-cards' }, ...shown.map(shownCard)) : null,
  );
}

/** The talk: the one message on what matters now, then the chat. */
function talk(model) {
  const { chat } = state;
  const brief = briefOf(model, { drafts: state.drafts });
  const first = h(
    'div',
    { class: 'home-said', 'data-who': 'agent' },
    h('span', { class: 'home-who' }, 'Delamain'),
    h(
      'div',
      { class: 'home-text' },
      h(
        'p',
        {},
        brief.text,
        brief.view ? ' ' : null,
        brief.view ? h('a', { href: `#${brief.view}` }, `Open ${AXIS_NAME.get(brief.view)}`) : null,
      ),
    ),
  );
  const thinking = chat.busy ? h('p', { class: 'home-thinking', role: 'status' }, 'Reading the repo…') : null;
  const failed = chat.error
    ? h('p', { class: 'banner home-error', 'data-tone': 'red', role: 'alert' }, chat.error)
    : null;
  return h(
    'div',
    { class: 'home-talk', 'aria-live': 'polite' },
    first,
    ...chat.messages.map(messageEl),
    thinking,
    failed,
  );
}

/** The chat box: built once, so that a draw keeps the typed text and the focus. */
function box() {
  if (state.box) {
    return state.box;
  }
  const input = h('textarea', {
    class: 'home-input',
    rows: '2',
    'aria-label': 'Ask Delamain',
    placeholder: 'Ask about Delamain, this repo, or what to do next',
  });
  const badge = h('span', { class: 'home-model' });
  const fresh = h('button', { type: 'button', class: 'ghost home-new' }, 'New chat');
  const go = h('button', { type: 'submit', class: 'primary home-send' }, 'Send');
  // A shell field: the box holds the text and the bar of its buttons as one control.
  const form = h(
    'form',
    { class: 'field home-box' },
    h('div', { class: 'field-box home-box-in' }, input, h('div', { class: 'home-box-bar' }, badge, fresh, go)),
  );
  const submit = () => {
    const text = input.value;
    if (text.trim() && !state.chat.busy) {
      input.value = '';
      void send(text);
    }
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submit();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submit();
    }
  });
  fresh.addEventListener('click', newChat);
  state.box = form;
  return form;
}

function starters(fresh) {
  const pills = (fresh ? STARTERS.fresh : STARTERS.known).map((words) => {
    const pill = h('button', { type: 'button', class: 'home-starter' }, words);
    pill.addEventListener('click', () => void send(words));
    return pill;
  });
  return h('div', { class: 'home-starters' }, ...pills);
}

/** The state mark of each tone of a tile: the shape says it too, not the colour alone. */
const TILE_MARK = { amber: 'needs', green: 'done', red: 'stopped', blue: 'progress', purple: 'review' };

/** The status row: one tile per view. A tile the agent just pointed at is lit. */
function statusRow(model) {
  const lit = new Set((state.chat.messages.at(-1)?.shown ?? []).map((s) => s.view));
  const tiles = tilesOf(model, { drafts: state.drafts }).map((t) =>
    h(
      'a',
      { class: 'card home-tile', href: t.hash, 'data-group': t.group, 'data-lit': lit.has(t.view) ? '' : null },
      h('span', { class: 'home-tile-name' }, stateMark(TILE_MARK[t.tone] ?? 'todo', t.line), t.name),
      h('span', { class: 'home-tile-line' }, t.line),
    ),
  );
  return h('nav', { class: 'home-row', 'aria-label': 'Status of each view' }, ...tiles);
}

/** Shows the passport in the inspector, or takes it away. A closed passport leaves the inspector as it is. */
function drawPassport(inspector) {
  const open = state.open && Boolean(state.passport);
  if (!open && !state.shown) {
    return;
  }
  state.shown = open;
  inspector.hidden = !open;
  inspector.replaceChildren(...(open ? [passportPanel()] : []));
}

/**
 * Draws the Home view.
 * @param {HTMLElement} el
 * @param {object | null} model
 * @param {object} nav
 */
export function render(el, model, nav) {
  state.nav = nav;
  state.model = model;
  if (!model) {
    el.replaceChildren(h('div', { class: 'empty' }, h('h1', {}, 'Opening the repo…')));
    return;
  }
  read(model);
  const fresh = isFresh(model, { drafts: state.drafts });
  const form = box();
  // Read before the form moves into the new tree: moving it takes the focus away.
  const focused = document.activeElement === form.querySelector('.home-input');
  const { chat } = state;
  form.querySelector('.home-model').textContent = providerBadge(model);
  form.querySelector('.home-send').disabled = chat.busy;
  form.querySelector('.home-new').hidden = chat.messages.length === 0;
  const talking = chat.messages.length > 0;
  const column = h(
    'div',
    { class: 'home-col' },
    hero(model, fresh),
    passLine(),
    talk(model),
    form,
    talking ? null : starters(fresh),
  );
  const root = h('section', { class: 'home', 'data-talking': talking ? '' : null }, column, statusRow(model));
  const scrolled = el.querySelector('.home-col')?.scrollTop ?? null;
  const grew = el.querySelectorAll('.home-said').length !== root.querySelectorAll('.home-said').length || chat.busy;
  el.replaceChildren(root);
  // The talk follows its newest message; else the place of the reader stays.
  column.scrollTop = grew || scrolled === null ? column.scrollHeight : scrolled;
  if (focused) {
    form.querySelector('.home-input').focus({ preventScroll: true });
  }
  drawPassport(nav.inspector);
}
