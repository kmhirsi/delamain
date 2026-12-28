import { agentButton, delamainMark } from '../../shell/agent-button.mjs';
import { banner } from '../../shell/banner.mjs';
import { h, icon } from '../../shell/dom.mjs';
import { failureOf } from '../../shell/failure.mjs';

const TEAM_PROMPT =
  'Set up Delamain for the whole team in this repo: run `npx @kmhirsi/delamain setup`, then finish what Health lists. Before you commit, push or create anything on GitHub, show me and wait.';

const state = { key: null, data: null, error: null, repo: '', fork: '', allowed: false, busy: false, done: null };

function fresh(root) {
  Object.assign(state, { repo: '', fork: '', allowed: false, busy: false, done: null, data: null, error: null });
  state.root = root;
}

async function answerOf(response) {
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.error);
  }
  return body;
}

function load(redraw) {
  const key = JSON.stringify([state.root, state.repo, state.fork]);
  if (state.key === key) {
    return;
  }
  state.key = key;
  const names = Object.entries({ repo: state.repo, fork: state.fork }).filter(([, value]) => value);
  fetch(`/private/plan?${new URLSearchParams(names)}`)
    .then(answerOf)
    .then(
      (data) => state.key === key && Object.assign(state, { data, error: null }),
      (error) => state.key === key && Object.assign(state, { error: failureOf(error) }),
    )
    .finally(redraw);
}

async function create(nav) {
  state.busy = true;
  nav.redraw();
  const { plan } = state.data;
  const body = { repo: state.repo || plan.ticketRepo, fork: state.fork, allowed: state.allowed };
  try {
    const headers = { 'content-type': 'application/json' };
    const done = await answerOf(await fetch('/private/setup', { method: 'POST', headers, body: JSON.stringify(body) }));
    Object.assign(state, { done, error: null });
    nav.draft?.(done.prompt);
  } catch (error) {
    state.error = failureOf(error);
  }
  state.busy = false;
  nav.redraw();
}

function button(words, { primary = false, disabled = false, click }) {
  const el = h('button', { type: 'button', class: primary ? 'btn primary' : 'btn', disabled }, words);
  el.addEventListener('click', () => !el.disabled && click());
  return el;
}

const list = (label, rows) => [
  h('span', { class: 'pv-label' }, label),
  h('ul', {}, ...rows.map((row) => h('li', {}, ...[row].flat()))),
];

const tag = (kind, words) => h('span', { class: 'chip', 'data-tone': kind }, words);

function choiceScreen(nav) {
  const { plan, others } = state.data;
  const owner = plan.sharedRepo?.split('/')[0] ?? 'your account';
  const pushed = others === 1 ? '1 other person pushed' : `${others} other people pushed`;
  const mine = h(
    'section',
    { class: 'pv-opt', 'data-on': others > 0 ? 'true' : null },
    h('h2', {}, 'Just for me', others > 0 ? tag('purple', 'suggested') : null),
    ...list('Your colleagues see', [['The branches and pull requests you send']]),
    ...list('Stays with you', [
      ['Tickets and board, in a private repo of yours'],
      ['Map, stories, glossary and agent settings'],
      ['Your own instructions, in ', h('code', {}, 'CLAUDE.local.md')],
    ]),
    button('Set up just for me', { primary: others > 0, click: () => nav.go('#health/private/set') }),
  );
  const team = h(
    'section',
    { class: 'pv-opt', 'data-on': others > 0 ? null : 'true' },
    h('h2', {}, 'For the team'),
    ...list('Your colleagues see', [
      ['A project board under ', h('b', {}, owner)],
      ['5 labels added to the repo'],
      ['Tickets as issues in the repo'],
      [
        h('code', {}, 'CLAUDE.md'),
        ', ',
        h('code', {}, 'GLOSSARY.md'),
        ' and ',
        h('code', {}, 'docs/'),
        ' in a pull request',
      ],
    ]),
    ...list('Stays with you', [['Run logs and costs']]),
    agentButton('Set up for the team', TEAM_PROMPT, nav.draft, { primary: others === 0 }),
  );
  return [
    h('h1', {}, 'How should Delamain live in this repo?'),
    h(
      'p',
      { class: 'pv-sub' },
      ...(plan.sharedRepo ? [h('code', {}, plan.sharedRepo), ' belongs to ', h('b', {}, owner), '. '] : []),
      others > 0 ? `${pushed} to it this month. ` : '',
      'Nothing has been created yet.',
    ),
    h('div', { class: 'pv-two' }, mine, team),
  ];
}

function nameInput(label, value, placeholder, key, redraw) {
  const input = h('input', { type: 'text', value, placeholder, 'aria-label': label, spellcheck: 'false' });
  input.addEventListener('change', () => {
    state[key] = input.value.trim();
    redraw();
  });
  return input;
}

export function step(n, title, about, end, { ok = false } = {}) {
  return h(
    'li',
    { class: 'pv-row' },
    h('span', { class: 'pv-step' }, ok ? icon('pass') : String(n)),
    h('div', { class: 'pv-grow' }, h('b', {}, title), h('p', {}, ...[about].flat())),
    end,
  );
}

function pushWords({ sharedRepo, canPush }) {
  if (!sharedRepo) {
    return 'Delamain knows it once the origin remote is a GitHub repo.';
  }
  return canPush
    ? ['You can push to ', h('code', {}, sharedRepo), '.']
    : ['You cannot push to ', h('code', {}, sharedRepo), ': name your fork.'];
}

function steps(nav) {
  const { plan } = state.data;
  const [login] = plan.ticketRepo.split('/');
  const allow = h('input', { type: 'checkbox' });
  allow.checked = state.allowed;
  allow.addEventListener('change', () => {
    state.allowed = Boolean(allow.checked);
    nav.redraw();
  });
  const source = h(
    'span',
    { class: 'pv-field' },
    plan.canPush ? h('span', {}, 'branches on ', h('code', {}, plan.sharedRepo), ', or your fork') : null,
    nameInput('Your fork', state.fork, plan.canPush ? 'owner/fork (optional)' : 'owner/fork', 'fork', nav.redraw),
  );
  return h(
    'ol',
    { class: 'cd pv-steps' },
    step(
      1,
      'Your private repo',
      'Holds the tickets and the master copy of the docs.',
      h(
        'span',
        { class: 'pv-field' },
        nameInput('Your private repo', state.repo || plan.ticketRepo, 'owner/name', 'repo', nav.redraw),
        h('small', {}, plan.exists ? 'exists, private' : 'new, private'),
      ),
    ),
    step(
      2,
      'Your board',
      'A GitHub Project under your account.',
      h('span', { class: 'pv-field' }, h('code', {}, login), h('small', {}, 'new, private')),
    ),
    step(3, 'Where pull requests come from', pushWords(plan), source),
    step(
      4,
      'Company policy',
      'Ticket text and code notes will be stored in your personal account.',
      h('label', { class: 'pv-allow' }, allow, ' I am allowed to do that'),
    ),
  );
}

const KINDS = {
  theirs: { words: 'in the repo', chip: ['blue', 'theirs'] },
  private: { words: 'yours already', chip: ['purple', 'private'] },
  missing: { words: 'not in the repo', chip: ['purple', 'private, to write'] },
};

function fileRows(files) {
  const rows = new Map();
  for (const { path, kind } of files) {
    const own = path === 'CLAUDE.md' || path === 'CLAUDE.local.md';
    const group = own ? path : `${kind}:${path.endsWith('/') ? 'folders' : 'docs'}`;
    rows.set(group, { kind, paths: [...(rows.get(group)?.paths ?? []), path] });
  }
  return [...rows.values()].map(({ kind, paths }) => {
    const known = KINDS[kind];
    const about = paths[0] === 'CLAUDE.local.md' && kind !== 'theirs' ? 'your extra instructions' : known.words;
    return h(
      'li',
      { class: 'pv-row' },
      h('span', { class: 'pv-grow pv-paths' }, ...paths.map((path) => h('code', {}, path))),
      h('span', { class: 'pv-about' }, about),
      tag(...known.chip),
    );
  });
}

function setScreen(nav) {
  const { plan, files } = state.data;
  const ready = state.allowed && plan.problems.length === 0 && !state.busy;
  const make = h(
    'button',
    { type: 'button', class: 'btn primary ag', disabled: !ready, 'aria-busy': state.busy ? 'true' : null },
    delamainMark(),
    state.busy ? 'Creating…' : 'Create and let Delamain write the files',
  );
  make.addEventListener('click', () => !make.disabled && void create(nav));
  return [
    h('h1', {}, 'Set up just for me'),
    h('p', { class: 'pv-sub' }, 'Check the four things below. Nothing is created until you press the button.'),
    ...plan.problems.map((problem) => banner('red', 'Setup cannot start.', problem)),
    ...plan.warnings.map((warning) => banner('amber', 'Check this first.', warning)),
    steps(nav),
    h(
      'section',
      { class: 'cd' },
      h(
        'header',
        { class: 'pv-head' },
        h('h3', {}, 'Files'),
        h(
          'p',
          {},
          "The repo's own files are used as they are. Only the missing ones are written, and they stay yours.",
        ),
      ),
      h('ul', { class: 'pv-list' }, ...fileRows(files)),
    ),
    h('div', { class: 'pv-foot' }, button('Back', { click: () => nav.go('#health/private') }), make),
    h('p', { class: 'pv-note' }, 'Opens a new chat with the request written. You press Enter.'),
  ];
}

function doneScreen(nav) {
  const { warnings } = state.done;
  return [
    h('h1', {}, 'Set up, just for you'),
    h('p', { class: 'pv-sub' }, 'The request to write your files is in a new chat. Press Enter there to start it.'),
    ...warnings.map((warning) => banner('amber', 'Look at this.', warning)),
    h('div', { class: 'pv-foot' }, button('Open Health', { primary: true, click: () => nav.go('#health') })),
  ];
}

function screenOf(rest, model, nav) {
  if (state.done) {
    return doneScreen(nav);
  }
  if (model?.webui?.private) {
    return [
      h('h1', {}, 'This clone is already set up just for you'),
      h('div', { class: 'pv-foot' }, button('Open Health', { primary: true, click: () => nav.go('#health') })),
    ];
  }
  const failure = state.error ? banner('red', 'Delamain could not do that.', state.error) : null;
  if (!state.data) {
    return [failure ?? h('p', { class: 'pv-sub' }, 'Reading the repo…')];
  }
  return [failure, ...(rest[0] === 'set' ? setScreen(nav) : choiceScreen(nav))];
}

export function renderSetup(el, rest, model, nav) {
  const root = model?.webui?.root ?? '';
  if (state.root !== root) {
    fresh(root);
    state.key = null;
  }
  if (!model?.webui?.private && !state.done) {
    load(nav.redraw);
  }
  const seen = JSON.stringify([rest, state, Boolean(model?.webui?.private)]);
  if (el.querySelector(':scope > .pv')?.dataset.seen === seen) {
    return;
  }
  el.replaceChildren(h('div', { class: 'pv', 'data-seen': seen }, ...screenOf(rest, model, nav).filter(Boolean)));
}
