import { renderDocs } from './docs.mjs';
import { renderSetup } from './private-setup.mjs';
import { privateHealth } from './private-health.mjs';
import { agentButton as delamainButton, setupButton } from '../../shell/agent-button.mjs';
import { h, icon, s } from '../../shell/dom.mjs';
import { fixLine, needsValue } from '../../../server/webui-fix.mjs';
import { isBusy, labelOf, pendingAction, settleAction } from './health-actions.mjs';
import { pendingNote, sourcePending } from '../../shell/pending.mjs';
import { providerNameOf } from '../../shell/status.mjs';
import { ask } from '../inspector/ticket-actions.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { lintList } from './lint-rules.mjs';
import { healthContext, healthDocsContext } from './health-context.mjs';
import { branchName, branchQuery, viewedBranch } from '../../shell/branch-menu.mjs';

const SETUP_COMMAND = 'npx @kmhirsi/delamain setup';
const FILE_LOGOS = '/v2/views/codebase/logos';

const LINES = {
  swarm: [
    ['circle', { cx: 10, cy: 4.5, r: 2 }],
    ['circle', { cx: 4.5, cy: 14.5, r: 2 }],
    ['circle', { cx: 15.5, cy: 14.5, r: 2 }],
    ['path', { d: 'M9 6.3l-3.6 6.4M11 6.3l3.6 6.4M6.5 14.5h7' }],
  ],
  board: [
    ['rect', { x: 2.5, y: 3, width: 15, height: 14, rx: 2 }],
    ['path', { d: 'M7.5 3v14M12.5 3v14M4.5 6.5h1M9.5 6.5h1M9.5 9.5h1M14.5 6.5h1' }],
  ],
  gate: [
    ['path', { d: 'M10 2.5l6 2.2v4.6c0 3.7-2.5 6.7-6 8.2-3.5-1.5-6-4.5-6-8.2V4.7z' }],
    ['path', { d: 'M7.3 10l1.9 1.9 3.5-3.8' }],
  ],
  book: [
    [
      'path',
      { d: 'M3 4.5c2.5-.8 5-.6 7 .8 2-1.4 4.5-1.6 7-.8v10.5c-2.5-.8-5-.6-7 .8-2-1.4-4.5-1.6-7-.8zM10 5.3v10.5' },
    ],
  ],
  arch: [
    ['rect', { x: 2.5, y: 2.5, width: 6, height: 6, rx: 1 }],
    ['rect', { x: 11.5, y: 2.5, width: 6, height: 6, rx: 1 }],
    ['rect', { x: 7, y: 11.5, width: 6, height: 6, rx: 1 }],
    ['path', { d: 'M5.5 8.5V10h9V8.5M10 10v1.5' }],
  ],
  ux: [
    ['circle', { cx: 4, cy: 5, r: 1.8 }],
    ['circle', { cx: 16, cy: 15, r: 1.8 }],
    ['path', { d: 'M5.8 5H12a2.5 2.5 0 010 5H8a2.5 2.5 0 000 5h6.2' }],
  ],
  ui: [
    [
      'path',
      {
        d: 'M10 2.5a7.5 7.5 0 100 15c1.2 0 1.8-.7 1.8-1.6 0-1.1-.9-1.4-.9-2.3 0-.8.7-1.3 1.5-1.3h1.9a3.2 3.2 0 003.2-3.2c0-3.7-3.4-6.6-7.5-6.6z',
      },
    ],
    ['circle', { cx: 6.5, cy: 9, r: 0.9 }],
    ['circle', { cx: 9, cy: 6, r: 0.9 }],
    ['circle', { cx: 12.8, cy: 6.8, r: 0.9 }],
  ],
  cli: [
    ['rect', { x: 2.5, y: 3.5, width: 15, height: 13, rx: 2 }],
    ['path', { d: 'M5.5 8L8 10l-2.5 2M10 12.5h4' }],
  ],
  key: [
    ['circle', { cx: 6.5, cy: 13.5, r: 3 }],
    ['path', { d: 'M8.7 11.3L16 4M13 7l2 2M15 5l1.5 1.5' }],
  ],
  models: [['path', { d: 'M10 2.5l6.5 3.7v7.6L10 17.5l-6.5-3.7V6.2zM3.5 6.2L10 10l6.5-3.8M10 10v7.5' }]],
  skills: [['path', { d: 'M11.5 2.5L4.5 11h5l-1 6.5 7-8.5h-5z' }]],
  hook: [
    ['path', { d: 'M7 3v8a3.5 3.5 0 007 0V9.5' }],
    ['path', { d: 'M12 11.5l2-2 2 2' }],
    ['circle', { cx: 7, cy: 3.5, r: 1 }],
  ],
  lint: [['path', { d: 'M4 5.5h12M4 10h8M4 14.5h5M12.5 14l1.8 1.8 3.2-3.6' }]],
  tag: [
    ['path', { d: 'M3 3.5h6.5L17 11l-6 6-7.5-7.5z' }],
    ['circle', { cx: 6.8, cy: 6.8, r: 1.1 }],
  ],
  plug: [['path', { d: 'M7 2.5v4M13 2.5v4M4.5 6.5h11v3a5.5 5.5 0 01-11 0zM10 15v2.5' }]],
  custom: [['path', { d: 'M3 10h3l2-6 4 12 2-6h3' }]],
  split: [['path', { d: 'M10 17V11M10 11L4.5 5.5M10 11l5.5-5.5M4.5 9V5.5H8M12 5.5h3.5V9' }]],
  file: [['path', { d: 'M5 2.5h7l3.5 3.5v11.5H5zM12 2.5V6h3.5M8 11.5l1.5 1.5 3-3' }]],
  text: [['path', { d: 'M4 5.5h12M4 10h7M4 14.5h4' }]],
  dice: [['path', { d: 'M3.5 3.5h13v13h-13zM7 7h.01M13 13h.01M10 10h.01M13 7h.01M7 13h.01' }]],
  machines: [['path', { d: 'M3 3.5h14v5.5H3zM3 11h14v5.5H3zM6 6.2h.01M6 13.8h.01' }]],
  two: [['path', { d: 'M3 4h6v12H3zM11 4h6v12h-6z' }]],
};

const GITHUB =
  'M12 .3a12 12 0 00-3.8 23.4c.6.1.8-.3.8-.6v-2c-3.3.7-4-1.6-4-1.6-.6-1.4-1.4-1.8-1.4-1.8-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 0-.8.4-1.3.7-1.6-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2 0-.3-.5-1.5.2-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 016 0C17.3 4.7 18.3 5 18.3 5c.7 1.7.2 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0012 .3';

function line(name) {
  const parts = (LINES[name] ?? LINES.custom).map(([tag, props]) => s(tag, props));
  return s('svg', { class: 'gi', viewBox: '0 0 20 20', 'aria-hidden': 'true' }, ...parts);
}

const logo = (name) => h('img', { class: 'fi', src: `${FILE_LOGOS}/${name}.svg`, alt: '', 'aria-hidden': 'true' });

const github = () =>
  s('svg', { class: 'fi mono', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, s('path', { d: GITHUB }));

const GROUPS = {
  gates: { title: 'Gates', about: 'What must pass before a round can land.', icon: () => line('gate') },
  swarm: { title: 'Swarm', about: 'What a swarm run needs from the repo.', icon: () => line('swarm') },
  tracker: { title: 'Tracker and board', about: 'Where tickets live and how agents move them.', icon: github },
  context: { title: 'Agent context', about: 'The few docs every agent reads first.', icon: () => line('book') },
  custom: { title: 'Custom checks', about: 'Checks this repo adds in board.json.', icon: () => line('custom') },
};

const OWN_SECTIONS = new Set(['harness', 'tests', 'views']);

const COLUMNS = [
  ['gates', 'context', 'custom'],
  ['swarm', 'tracker'],
];

const ROW_ICONS = {
  'agent-cli': () => line('cli'),
  'agent-signin': () => line('key'),
  'agent-definitions': () => line('swarm'),
  'webui-skills': () => line('skills'),
  'model-check': () => line('models'),
  'models-listed': () => line('models'),
  'tests-split': () => line('split'),
  'tests-one-file': () => line('file'),
  'tests-output': () => line('text'),
  'tests-flaky': () => line('dice'),
  'tests-parallel': () => line('two'),
  'tests-machines': () => line('machines'),
  'tests-weakened': () => line('gate'),
  'git-hooks': () => line('hook'),
  'gates-cover': () => line('gate'),
  'lint-strict': () => line('lint'),
  suppressions: () => line('lint'),
  'coding-standards-doc': () => logo('markdown'),
  'shared-install': () => logo('npm'),
  'pipeline-file': () => logo('json'),
  'pipeline-unit-ui': () => logo('json'),
  'ui-check': () => logo('json'),
  'pipeline-shot': () => line('ui'),
  'demonstrator-definition': () => line('swarm'),
  'demonstrator-browser': () => line('ui'),
  'gh-login': () => line('key'),
  'board-config': () => line('board'),
  'triage-labels': () => line('tag'),
  'claude-md': () => logo('markdown'),
  glossary: () => logo('markdown'),
  adr: () => logo('markdown'),
  'mcp-config': () => line('plug'),
  'map-doc': () => logo('markdown'),
  'accepted-findings': () => logo('json'),
  'stories-doc': () => logo('markdown'),
  'design-spec': () => logo('json'),
  'design-report': () => logo('markdown'),
};

const HARNESS_ROWS = ['agent-cli', 'agent-signin', 'agent-definitions', 'webui-skills', 'model-check', 'models-listed'];

const HARNESS_BY = {
  claude: 'Anthropic · the first harness of Delamain',
  antigravity: 'Google · a second plan to run swarms on',
};

const VIEWS = [
  {
    id: 'architecture',
    title: 'Architecture',
    about: 'The parts of the product and their files.',
    hash: '#codebase',
    icon: 'arch',
    write: (check) => (check.status === 'warn' ? 'Update the map' : 'Write the map'),
  },
  {
    id: 'journeys',
    title: 'Journeys',
    about: 'What a user can do, story by story.',
    hash: '#design',
    icon: 'ux',
    write: () => 'Write the stories',
  },
  {
    id: 'ui',
    title: 'UI',
    about: 'Tokens, components and the rules they follow.',
    hash: '#ui',
    icon: 'ui',
    write: () => 'Read the UI',
  },
];

const VIEW_FILES = {
  'map-doc': 'docs/MAP.md',
  'accepted-findings': 'docs/agents/accepted-findings.json',
  'stories-doc': 'docs/STORIES.md',
  'design-spec': 'docs/design/design-spec.json',
  'design-report': 'docs/design/DESIGN-REPORT.md',
};

const FIX_WORDS = {
  'agent-definitions': 'Install agents',
  'webui-skills': 'Install skills',
  'own-copies': 'Take them out',
  'git-hooks': 'Install hooks',
  'triage-labels': 'Create labels',
  'board-config': 'Create the board',
  'pipeline-file': 'Write default',
  'tests-split': 'Split them',
  'tests-one-file': 'Set it',
  'tests-output': 'Make it short',
  'tests-flaky': 'Fix it',
  'tests-parallel': 'Fix it',
  'tests-machines': 'Trim them',
  'tests-weakened': 'Turn it on',
};

const TRIED = new Set(['tests-output', 'tests-parallel']);

const LEVEL_NAMES = { coding: 'While coding', ticket: 'To finish a ticket', feature: 'To finish a feature' };

const DOC_PAGES = {
  'claude-md': 'rules',
  'map-doc': 'map',
  glossary: 'glossary',
  adr: 'adr',
  'coding-standards-doc': 'standards',
};

const AT_START = [
  ['Gates are green on main', 'the last CI run of the base branch'],
  ['A planned model on each ticket', 'of the feature you start'],
  ['Plan usage', 'shown in the status bar'],
];

const COUNTED = new Set(['pass', 'warn', 'fail']);

const state = {
  nav: null,
  busy: new Set(),
  branch: { at: null, health: null, error: null },
  viewed: null,
  tab: null,
};

function readBranch(viewed) {
  const at = `${viewed.query}@${viewed.sha}`;
  if (viewed.checkedOut || state.branch.at === at) {
    return;
  }
  state.branch = { at, health: null, error: null };
  fetch(`/health${branchQuery(viewed)}`)
    .then(async (response) => {
      const body = await response.json();
      if (!response.ok) {
        throw new Error(body.error);
      }
      return body.health;
    })
    .then(
      (health) => Object.assign(state.branch.at === at ? state.branch : {}, { health }),
      (error) => Object.assign(state.branch.at === at ? state.branch : {}, { error: failureOf(error) }),
    )
    .finally(() => state.nav?.redraw?.());
}

const ofBranch = (check) => state.viewed?.checkedOut === false && !check.machine;

async function runBusy(mark, path, body) {
  state.busy = pendingAction(state.busy, mark);
  state.nav.redraw?.();
  try {
    return await state.nav.post(path, body);
  } finally {
    state.busy = settleAction(state.busy, mark);
    state.nav.redraw?.();
  }
}

const tallied = (check) => !check.optional && COUNTED.has(check.status);

const counts = (check) => tallied(check) && !check.extra;

function tally(checks, which = tallied) {
  const counted = checks.filter(which);
  return { done: counted.filter((c) => c.status === 'pass').length, total: counted.length };
}

function markOf(check) {
  if (check.status === 'pass') {
    return 'ok';
  }
  if (check.optional || !COUNTED.has(check.status)) {
    return 'opt';
  }
  return check.status === 'warn' ? 'warn' : 'no';
}

function statusMark(kind) {
  const ring = { cx: 8, cy: 8, r: 6.5, 'stroke-dasharray': kind === 'opt' ? '2.4 2.4' : null };
  const paths = {
    ok: 'M5 8.2l2 2 4-4.4',
    no: 'M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8',
    warn: 'M8 4.8v3.8M8 11h.01',
  };
  const words = { ok: 'Set up', no: 'Not set up', warn: 'Needs work', opt: 'Optional' };
  return s(
    'svg',
    { class: `st ${kind}`, viewBox: '0 0 16 16', role: 'img', 'aria-label': words[kind] },
    s('circle', ring),
    paths[kind] ? s('path', { d: paths[kind] }) : null,
  );
}

function button(text, mark, { primary = false, big = false, click }) {
  const running = isBusy(state.busy, mark);
  const classes = ['btn', primary && 'primary', big && 'big'].filter(Boolean).join(' ');
  const props = { type: 'button', class: classes, 'data-item': mark };
  if (running) {
    Object.assign(props, { disabled: true, 'aria-busy': 'true', 'data-sent': '' });
  }
  const el = h('button', props, labelOf(text, running));
  el.addEventListener('click', click);
  return el;
}

const draftChat = (ready, more) => state.nav.draft?.(ready, more);

const agentButton = (text, mark, prompt, { primary, big } = {}) =>
  delamainButton(text, prompt, draftChat, { primary, big, props: { 'data-item': mark } });

function copy(text) {
  void globalThis.navigator?.clipboard?.writeText(text);
}

function showCommand(title, command, note) {
  ask(title, [h('pre', { class: 'fix-command' }, command), h('p', {}, note)], {
    label: 'Copy',
    submit: () => copy(command),
  });
}

async function openFile({ id, title }) {
  let detail;
  try {
    const response = await fetch(`/health-file?id=${encodeURIComponent(id)}${branchQuery(state.viewed, '&')}`);
    detail = await response.json();
  } catch (error) {
    detail = { error: failureOf(error) };
  }
  const body = detail.error ? h('p', {}, detail.error) : h('pre', { class: 'fix-file' }, detail.text);
  ask(detail.file ?? title, [body], {});
}

const keyOf = ({ id, provider }) => (provider ? `${id}:${provider}` : id);

function promptOf(fix) {
  if (fix?.prompt) {
    return fix.prompt;
  }
  return fix?.skill ? `/${fix.skill}` : null;
}

const UPDATE = /--force$/u;

function wordOf(check) {
  if (UPDATE.test(check.fix?.command ?? '')) {
    return 'Update';
  }
  return TRIED.has(check.id) && check.fix?.command ? 'Try it' : (FIX_WORDS[check.id] ?? 'Fix');
}

function fixButton(check) {
  const { fix } = check;
  const word = wordOf(check);
  const mark = keyOf(check);
  const prompt = promptOf(fix);
  const primary = markOf(check) === 'no';
  if (prompt) {
    return agentButton(word, mark, prompt, { primary });
  }
  const command = fixLine(fix);
  if (!command || !fix.command) {
    return null;
  }
  if (needsValue(command)) {
    const note = 'Replace each <value>, then run the command in a terminal.';
    return button('Copy', mark, { click: () => showCommand(`Fix: ${check.title}`, command, note) });
  }
  const body = { action: 'health-fix', id: check.id, provider: check.provider };
  const click = async () => {
    await runBusy(mark, '/action', body);
    if (TRIED.has(check.id)) {
      await runBusy(mark, '/health-again', {});
    }
  };
  return button(word, mark, { primary, click: () => void click() });
}

function actionsOf(check) {
  if (ofBranch(check)) {
    return check.fix?.open ? [button('Open', `open:${check.id}`, { click: () => void openFile(check) })] : [];
  }
  if (check.id === 'model-check') {
    const body = { provider: check.provider, check: check.id };
    const mark = keyOf(check);
    return [button('Check models', mark, { click: () => void runBusy(mark, '/health-run', body) })];
  }
  const out = [];
  if (check.status !== 'pass' && check.status !== 'skip') {
    out.push(fixButton(check));
  }
  if (check.link) {
    const props = { class: 'button btn', href: check.link.href, target: '_blank', rel: 'noreferrer' };
    out.push(h('a', props, check.link.text));
  }
  if (check.review) {
    const mark = `review:${check.id}`;
    out.push(button('Review', mark, { click: () => void runBusy(mark, '/health-review', { id: check.id }) }));
  }
  const page = DOC_PAGES[check.id];
  if (page && check.status !== 'fail') {
    out.push(button('View', `view:${check.id}`, { click: () => state.nav.go(`#health/docs/${page}`) }));
  } else if (check.fix?.open && check.group !== 'context') {
    out.push(button('Open', `open:${check.id}`, { click: () => void openFile(check) }));
  }
  return out.filter(Boolean);
}

function findingsOf({ review }) {
  if (!review?.findings?.length) {
    return null;
  }
  const items = review.findings.map(({ message, file, line: at }) => {
    const where = [file, at].filter(Boolean).join(':');
    const linked = at && review.files.includes(file);
    const href = linked ? `#health/docs/lines/${encodeURIComponent(file)}/${at}` : null;
    const ref = href ? h('a', { href }, where) : where;
    return h('li', {}, ...(where ? [ref, ' '] : []), message);
  });
  return h('ul', { class: 'check-findings' }, ...items);
}

export function row(check, { name = check.title, note = null } = {}) {
  const kind = markOf(check);
  const blocks = check.blocking && check.status === 'fail' && !ofBranch(check);
  const cost = check.review?.costUsd === undefined ? null : `review $${check.review.costUsd.toFixed(4)}`;
  const detail = [check.detail, cost, blocks ? 'blocks Start' : note].filter(Boolean).join(' · ');
  const machine = check.machine
    ? h('span', { class: 'tag', title: 'Read on this machine, the same on every branch' }, 'this machine')
    : null;
  const optional = check.optional ? h('span', { class: 'tag' }, 'optional') : null;
  const acts = actionsOf(check);
  return h(
    'li',
    {
      class: `check ${kind}`,
      'data-check': check.id,
      'data-provider': check.provider ?? null,
      'data-status': check.status,
      tabindex: '-1',
    },
    statusMark(kind),
    h('span', { class: 'ri' }, (ROW_ICONS[check.id] ?? (() => line('custom')))()),
    h(
      'div',
      { class: 'ckb' },
      h('b', {}, name),
      optional,
      machine,
      h('p', { title: detail }, detail),
      findingsOf(check),
      lintList(check.rules, {
        button,
        locked: ofBranch(check),
        send: (own, body) => runBusy(own, '/health-lint', body),
      }),
    ),
    acts.length > 0 ? h('span', { class: 'acts' }, ...acts) : null,
  );
}

function badge({ done, total }, words = null) {
  const all = total > 0 && done === total;
  return h('span', { class: `cnt${all ? ' all' : ''}` }, words ?? `${all ? '✓ ' : ''}${done} of ${total}`);
}

function group(id, checks) {
  const meta = GROUPS[id] ?? { title: id, about: '', icon: () => line('custom') };
  return h(
    'section',
    { class: 'cd grp', 'data-group': id },
    h(
      'header',
      {},
      h('span', { class: 'gic' }, meta.icon()),
      h('div', {}, h('h3', {}, meta.title), h('p', {}, meta.about)),
      badge(tally(checks)),
    ),
    h('ul', {}, ...checks.map((check) => row(check))),
  );
}

function columns(checks) {
  const cols = COLUMNS.map((ids) => {
    const cards = ids
      .map((id) => [id, checks.filter((c) => c.group === id)])
      .filter(([, list]) => list.length > 0)
      .map(([id, list]) => group(id, list));
    return h('div', {}, ...cards);
  });
  return h('div', { class: 'hcols' }, ...cols);
}

function harnessesOf(health, model) {
  if (health.harnesses?.length) {
    return health.harnesses;
  }
  const ids = [...new Set(health.checks.filter((c) => c.group === 'harness').map((c) => c.provider))];
  return ids
    .filter(Boolean)
    .map((id) => ({ id, name: providerNameOf(model, id), required: id === 'claude', checked: true }));
}

const place = (c) => (HARNESS_ROWS.includes(c.id) ? HARNESS_ROWS.indexOf(c.id) : HARNESS_ROWS.length);

function harnessRows(checks, id) {
  const own = checks.filter((c) => c.group === 'harness' && c.provider === id);
  return own.toSorted((a, b) => place(a) - place(b));
}

const need = (harness) =>
  h('span', { class: `need${harness.required ? ' required' : ''}` }, harness.required ? 'required' : 'optional');

function tab(harness, rows, on) {
  const { done, total } = tally(rows);
  let kind = 'opt';
  if (harness.checked) {
    kind = done === total ? 'ok' : 'no';
  }
  const note = harness.checked ? `${done} of ${total}` : 'not installed';
  const el = h(
    'button',
    {
      type: 'button',
      class: `tab${on ? ' on' : ''}`,
      role: 'tab',
      'aria-selected': on ? 'true' : 'false',
      'data-tab': harness.id,
    },
    icon(`provider-${harness.id}`),
    h('span', {}, h('b', {}, harness.name), h('i', {}, note)),
    statusMark(kind),
  );
  el.addEventListener('click', () => {
    state.tab = harness.id;
    state.nav.redraw?.();
  });
  return el;
}

function lookAgain() {
  void runBusy('again', '/health-again', {});
}

function absent(harness) {
  const install = () =>
    showCommand(
      `Install ${harness.name}`,
      harness.install ?? `install ${harness.bin}`,
      'Run it in a terminal, then press Look again.',
    );
  return h(
    'div',
    { class: 'abs' },
    h(
      'p',
      {},
      `${harness.name} is not on this machine: no `,
      h('code', {}, harness.bin ?? harness.id),
      ' on PATH. Nothing here counts until it is installed. Then Delamain checks its sign-in, agents, skills and models the same way.',
    ),
    h(
      'span',
      { class: 'acts' },
      button('How to install', `install:${harness.id}`, { click: install }),
      button('Look again', 'again', { click: lookAgain }),
    ),
  );
}

function pane(harness, rows) {
  const by = HARNESS_BY[harness.id] ?? null;
  const body = harness.checked ? h('ul', { class: 'three' }, ...rows.map((check) => row(check))) : absent(harness);
  return h(
    'div',
    { class: 'pane', role: 'tabpanel', 'data-pane': harness.id },
    h('div', { class: 'ph' }, h('h3', {}, harness.name, need(harness)), by ? h('p', {}, by) : null),
    body,
  );
}

function harnesses(health, model) {
  const list = harnessesOf(health, model).toSorted((a, b) => Number(b.required) - Number(a.required));
  if (list.length === 0) {
    return null;
  }
  const shown = list.find((one) => one.id === state.tab) ?? list[0];
  const tabs = list.map((one) => tab(one, harnessRows(health.checks, one.id), one === shown));
  return h(
    'div',
    { class: 'sec' },
    h(
      'div',
      { class: 'sech' },
      h(
        'div',
        {},
        h('h3', {}, 'Harnesses'),
        h(
          'p',
          {},
          'The agent CLIs that Delamain can drive. Claude Code is required. Each other one is found by itself and checked the same way.',
        ),
      ),
    ),
    h(
      'section',
      { class: 'cd', 'data-group': 'harness' },
      h('div', { class: 'tabbar', role: 'tablist' }, ...tabs),
      pane(shown, harnessRows(health.checks, shown.id)),
    ),
  );
}

function level({ id, cmd, about, bad, time, runs }) {
  const last = runs > 0 ? `last ${runs} ${runs === 1 ? 'run' : 'runs'}` : null;
  return h(
    'div',
    { class: 'ts-l', 'data-level': id, 'data-bad': bad ? '' : null },
    h('small', {}, LEVEL_NAMES[id]),
    h('strong', {}, time ?? 'no runs yet'),
    h('code', { title: cmd }, cmd),
    h('p', {}, [about, last].filter(Boolean).join(' · ')),
  );
}

function testsSection(checks) {
  const own = checks.filter((c) => c.group === 'tests');
  if (own.length === 0) {
    return null;
  }
  const levels = own.find((c) => c.levels)?.levels ?? [];
  return h(
    'div',
    { class: 'sec' },
    h(
      'div',
      { class: 'sech' },
      h(
        'div',
        {},
        h('h3', {}, 'Tests'),
        h(
          'p',
          {},
          'How agents check their own work: how long it takes, and whether the answer can be trusted. Nothing here blocks Start.',
        ),
      ),
      badge(tally(own)),
    ),
    h(
      'section',
      { class: 'cd grp', 'data-group': 'tests' },
      levels.length > 0 ? h('div', { class: 'ts-levels' }, ...levels.map(level)) : null,
      h('ul', { class: 'ts-rows' }, ...own.map((check) => row(check))),
    ),
  );
}

function missingOf(checks) {
  return checks.find((c) => counts(c) && c.status !== 'pass' && promptOf(c.fix));
}

function viewCard(view, checks) {
  const own = checks.filter((c) => c.group === 'views' && c.view === view.id);
  const missing = missingOf(own);
  const fileRows = own.map((check) => row(check, { name: VIEW_FILES[check.id] ?? check.title }));
  const open = button('Open the view', `view:${view.id}`, { click: () => state.nav.go(view.hash) });
  const write =
    missing && !ofBranch(missing)
      ? agentButton(view.write(missing), `write:${view.id}`, promptOf(missing.fix), { primary: true })
      : null;
  return h(
    'section',
    { class: 'cd grp vw', 'data-view': view.id },
    h(
      'header',
      {},
      h('span', { class: 'gic' }, line(view.icon)),
      h('div', {}, h('h3', {}, view.title), h('p', {}, view.about)),
      badge(tally(own)),
      h('span', { class: 'acts' }, write, open),
    ),
    h('ul', {}, ...fileRows),
  );
}

function viewFiles(checks) {
  const own = checks.filter((c) => c.group === 'views');
  if (own.length === 0) {
    return null;
  }
  const prompts = VIEWS.map((view) => missingOf(own.filter((c) => c.view === view.id)))
    .filter((check) => check && !ofBranch(check))
    .map((check) => promptOf(check.fix));
  const all =
    prompts.length > 1
      ? agentButton(
          prompts.length === 3 ? 'Write all three' : 'Write both',
          'write:views',
          prompts.map((text, n) => `${n + 1}. ${text}`).join('\n'),
          { primary: true },
        )
      : null;
  return h(
    'div',
    { class: 'sec' },
    h(
      'div',
      { class: 'sech' },
      h(
        'div',
        {},
        h('h3', {}, 'Files of the three views'),
        h('p', {}, 'Architecture, Journeys and UI each read files of the repo. Without them the view opens empty.'),
      ),
      all ? h('span', { class: 'acts' }, all) : null,
    ),
    h('div', { class: 'grid3' }, ...VIEWS.map((view) => viewCard(view, own))),
  );
}

function strip() {
  return h(
    'section',
    { class: 'cd strip' },
    h(
      'div',
      {},
      h('h3', {}, 'Checked when you press Start, not here'),
      h('p', {}, 'These change with every commit and ticket, so they are read fresh at the one moment they matter.'),
    ),
    h('ul', {}, ...AT_START.map(([title, about]) => h('li', {}, h('b', {}, title), h('span', {}, about)))),
    h('a', { class: 'button btn', href: '#map' }, 'See the Start check'),
  );
}

function runGc() {
  void state.nav.post('/action', { key: null, action: 'gc', args: {} });
}

function tidy(warnings) {
  const stale = warnings.find((w) => w.id === 'stale');
  if (!stale) {
    return null;
  }
  return h(
    'p',
    { class: 'tidy', 'data-check': 'stale' },
    h('b', {}, 'Tidy up · '),
    stale.text,
    ' ',
    button('Clean up', 'gc', { click: runGc }),
  );
}

function banners(warnings) {
  const loud = warnings.filter((w) => w.id !== 'stale' && w.id !== 'branches');
  if (loud.length === 0) {
    return null;
  }
  const items = loud.map(({ id, text, command, blocking }) =>
    h(
      'li',
      { class: 'banner', 'data-check': id },
      h('p', {}, blocking ? `${text} · blocks Start` : text),
      command ? h('code', {}, command) : null,
    ),
  );
  return h('ul', { class: 'health-warnings' }, ...items);
}

const number = (n) => n.toLocaleString('en-US');

function choiceCard({ title, best, words, act }) {
  const tag = best ? h('span', { class: 'tag best' }, 'Recommended') : null;
  return h(
    'div',
    { class: 'pick', 'data-best': best ? '' : null },
    h('h3', {}, title, tag),
    h('p', {}, words),
    h('span', { class: 'acts' }, act),
  );
}

export function copiesChoice(checks) {
  const check = checks.find((one) => one.id === 'own-copies' && one.choice);
  if (!check || ofBranch(check)) {
    return null;
  }
  const { files, changes, mb, old, version, keep } = check.choice;
  const title = old
    ? 'This repo commits its copies of Delamain, and they are from another version'
    : 'This repo commits its copies of Delamain';
  const update = old
    ? `Updating them to ${version} changes ${number(changes)} of ${number(files)} files. `
    : `They are ${number(files)} files, and each update changes many of them. `;
  const out = {
    title: 'Take them out of git',
    best: true,
    words: `Delamain uses the one copy in your home folder, updated with the app. The repo gets ${mb > 0 ? `${mb} MB` : `${number(files)} files`} smaller and the next updates change no file. People who clone the repo install Delamain themselves. The change is staged: you commit it.`,
    act: button('Take them out', 'own-copies', {
      primary: true,
      click: () => void runBusy('own-copies', '/action', { action: 'health-fix', id: 'own-copies' }),
    }),
  };
  const stay = {
    title: 'Keep them in git',
    words:
      'Everyone who clones the repo gets them. A chat leaves the folders out of your gates first, then updates. Each update stays a big commit.',
    act: agentButton('Leave them out of the gates', 'keep-copies', keep),
  };
  return h(
    'section',
    { class: 'loud-choice', role: 'alert', 'data-check': 'own-copies-choice' },
    h('h2', {}, title),
    h(
      'p',
      {},
      `${update}Your gates, such as format and lint, read those files too unless they leave them out. Choose before you update, or a commit may not pass.`,
    ),
    h('div', { class: 'picks' }, choiceCard(out), choiceCard(stay)),
  );
}

function hero(health, { choose, private: mine } = {}) {
  const command = mine ? `${SETUP_COMMAND} --private` : SETUP_COMMAND;
  const { done, total } = tally(health.checks, counts);
  const left = total - done;
  const blocking = health.checks.some((c) => c.blocking && c.status === 'fail');
  let tone = blocking ? 'red' : 'amber';
  if (left === 0) {
    tone = 'green';
  }
  const meter = h(
    'div',
    { class: 'meter', 'data-tone': tone, role: 'img', 'aria-label': `${done} of ${total} set up` },
    h('b', {}, String(done)),
    h('span', {}, `of ${total}`),
  );
  if (left === 0) {
    return h(
      'section',
      { class: 'hero ready' },
      meter,
      h('div', {}, h('h2', {}, 'Ready for agents'), h('p', {}, 'Every part of the setup is in place.')),
    );
  }
  const many = left > 3;
  const about = many
    ? 'Each one has a button that does it. Or run them all, in order, and answer the questions it asks.'
    : 'Each one has a button that fixes it.';
  const bar = h(
    'div',
    { class: 'prog', 'data-tone': tone },
    h('i', { style: `width:${Math.round((100 * done) / (total || 1))}%` }),
  );
  const choice = choose
    ? h('a', { class: 'button primary big', href: '#health/private' }, 'Choose how to set up')
    : null;
  const all =
    many && health.setup
      ? h(
          'span',
          { class: 'acts' },
          setupButton('Set up this repo', health.setup, draftChat, {
            primary: true,
            big: true,
            props: { 'data-item': 'setup' },
          }),
          button('Copy the command', 'copy-setup', { big: true, click: () => copy(command) }),
        )
      : null;
  const acts = choice ? h('span', { class: 'acts' }, choice) : all;
  return h(
    'section',
    { class: 'hero' },
    meter,
    h(
      'div',
      { class: 'hero-words' },
      h('h2', {}, `${left} ${left === 1 ? 'thing' : 'things'} left to set up`),
      h('p', {}, about),
      bar,
    ),
    acts,
  );
}

function waitWords(viewed) {
  if (viewed.checkedOut) {
    return 'The checks have no result yet.';
  }
  return state.branch.error ?? `Checking ${branchName(viewed)}: its files are read from git, nothing is checked out.`;
}

const shownHealth = (model, viewed) => (viewed.checkedOut ? model?.health : state.branch.health);

function pageOf(model, viewed, mine) {
  const health = shownHealth(model, viewed);
  const warnings = model?.warnings ?? [];
  const reading = pendingNote(['stale'], model);
  if (!health) {
    return [banners(warnings), ...mine, h('p', { class: 'health-wait' }, waitWords(viewed)), reading, tidy(warnings)];
  }
  const groups = health.checks.filter((c) => !OWN_SECTIONS.has(c.group));
  return [
    banners(warnings),
    ...mine,
    copiesChoice(health.checks),
    hero(health, model?.webui),
    harnesses(health, model),
    testsSection(health.checks),
    columns(groups),
    viewFiles(health.checks),
    strip(),
    reading,
    tidy(warnings),
  ];
}

function seenOf(model, viewed, mine) {
  const names = [model?.defaultProvider, model?.provider, model?.providers];
  return JSON.stringify([
    viewed,
    mine,
    model?.webui?.choose ?? false,
    shownHealth(model, viewed) ?? null,
    state.branch.error,
    model?.warnings ?? [],
    names,
    [...state.busy],
    state.tab,
    sourcePending('stale', model),
  ]);
}

function subtitle(model, repo) {
  const shared = model?.webui?.private?.sharedRepo;
  return shared
    ? `Private mode. Delamain has added nothing to ${shared}.`
    : `What ${repo || 'this repo'} needs so that agents work well in it. Set up once.`;
}

function head(model) {
  const repo = String(model?.webui?.repo ?? '')
    .split('/')
    .pop();
  const again = button('Check again', 'again', { click: lookAgain });
  return h(
    'header',
    { class: 'health-head' },
    h('h1', {}, 'Health'),
    h('p', {}, subtitle(model, repo)),
    h('span', { class: 'acts' }, again),
  );
}

export function render(el, model, nav) {
  state.nav = nav;
  const [page, ...rest] = typeof nav?.arg === 'string' ? nav.arg.split('/') : [];
  const viewed = viewedBranch(model?.webui?.head);
  state.viewed = viewed;
  if (page === 'private') {
    renderSetup(el, rest, model, nav);
    return;
  }
  if (page === 'docs') {
    petSees('health', healthDocsContext(rest));
    renderDocs(el, rest, viewed);
    return;
  }
  readBranch(viewed);
  petSees(
    'health',
    healthContext({ health: shownHealth(model, viewed), branch: viewed.name, warnings: model?.warnings ?? [] }),
  );
  const mine = privateHealth(model, nav);
  const seen = seenOf(model, viewed, mine.stamp);
  if (el.querySelector(':scope > .health')?.dataset.seen === seen) {
    return;
  }
  el.replaceChildren(
    head(model),
    h('div', { class: 'health', 'data-seen': seen }, ...pageOf(model, viewed, mine.nodes)),
  );
}
