// The Mockups step of a plan session (SPEC 5.5, 5.12): the chat with the designer, one card per screen and the files
// that the step stores. `actions` is the state of the view and what it can do; every part of it is optional.
import { h } from '../../shell/dom.mjs';
import { checksList, coverage } from './plan-checks.mjs';
import { orb } from '../../shell/marks.mjs';

const query = (id, screen, v) =>
  `id=${encodeURIComponent(id)}&screen=${encodeURIComponent(screen)}&v=${encodeURIComponent(v)}`;

/** The newest version number of a mockup; 0 for none. */
const latestOf = (mockup) => Math.max(0, ...(mockup?.versions ?? []).map((v) => v.version));

/** `drawing`, `to approve`, `change asked` or `approved`. */
export function stateOf(mockup) {
  const latest = latestOf(mockup);
  if (mockup?.running) {
    return latest === 0 ? 'drawing' : 'change asked';
  }
  if (latest === 0) {
    return 'drawing';
  }
  return mockup.approved === latest ? 'approved' : 'to approve';
}

function button(text, item, click, { kind = null, off = false } = {}) {
  const el = h('button', { type: 'button', class: kind, 'data-item': item, disabled: off }, text);
  el.addEventListener('click', click);
  return el;
}

/** One card: the PNG, the title, `v<k> · <width> px`, the state chip, and Open, Versions and Approve. */
export function mockupCard(screen, mockup, actions = {}) {
  const version = latestOf(mockup);
  const state = stateOf(mockup);
  const selected = actions.selected === screen.id;
  const picture =
    version > 0 && actions.id
      ? h('img', {
          class: 'mockup-png',
          alt: `${screen.title}, version ${version}`,
          src: `/plan/mockup.png?${query(actions.id, screen.id, version)}`,
        })
      : h('div', { class: 'mockup-png drawing' }, orb({ role: 'designer', model: 'opus', size: 48 }));
  const none = version === 0;
  const select = () => actions.select?.(screen.id);
  const card = h(
    'article',
    {
      class: 'mockup-card',
      'data-screen': screen.id,
      'data-state': state,
      'aria-current': selected ? 'true' : null,
      'aria-label': `${screen.title}: ${state}`,
    },
    picture,
    h(
      'div',
      { class: 'mockup-meta' },
      h('h3', {}, screen.title),
      h('span', { class: 'mockup-version' }, `v${version} · ${screen.width} px`),
      h('span', { class: 'plan-chip mockup-state', 'data-state': state }, state),
      h('span', { class: 'mockup-checks-count' }, coverage(mockup.checks)),
    ),
    h(
      'div',
      { class: 'mockup-actions' },
      button('Open', `open:${screen.id}`, () => actions.open?.(screen.id, version), { off: none }),
      button('Versions', `versions:${screen.id}`, () => actions.versions?.(screen.id), { off: none }),
      state === 'approved'
        ? null
        : button('Approve', `approve:${screen.id}`, () => actions.approve?.(screen.id, version), {
            kind: 'solid',
            off: none || state === 'change asked',
          }),
    ),
  );
  card.addEventListener('click', select);
  return card;
}

/** The iframe of one version: scripts run, no same origin, and the server's CSP allows no network. */
function frame(actions, screen, v) {
  const el = h('iframe', {
    class: 'mockup-frame',
    sandbox: 'allow-scripts',
    title: `${screen.title} v${v}`,
    src: `/plan/mockup?${query(actions.id, screen.id, v)}`,
    style: `width:${screen.width}px`,
  });
  return h(
    'section',
    { class: 'mockup-open', 'aria-label': `${screen.title} v${v}` },
    h(
      'header',
      {},
      h('h3', {}, `${screen.title} · v${v}`),
      button('Close', 'close-open', () => actions.close?.()),
    ),
    h('div', { class: 'mockup-scroll' }, el),
  );
}

function versionsList(actions, screen, mockup) {
  const list = (mockup?.versions ?? []).map((v) =>
    h(
      'li',
      {},
      h('span', {}, `v${v.version}${mockup.approved === v.version ? ' · approved' : ''}`),
      button('Open', `open:${screen.id}:${v.version}`, () => actions.open?.(screen.id, v.version)),
      mockup.approved === v.version
        ? null
        : button('Approve', `approve:${screen.id}:${v.version}`, () => actions.approve?.(screen.id, v.version)),
    ),
  );
  return h('section', { class: 'mockup-versions', 'aria-label': `Versions of ${screen.title}` }, h('ul', {}, ...list));
}

const FIELDS = [
  ['title', 'Title', 'text'],
  ['view', 'View', 'text'],
  ['width', 'Width (px)', 'number'],
  ['theme', 'Theme', 'select'],
  ['fixture', 'Fixture', 'text'],
  ['exists', 'The view exists today', 'checkbox'],
];

/** The form of a new screen: the same fields as a screen; its submit starts one designer turn. */
function screenForm(actions) {
  const values = { title: '', view: '', width: '1440', theme: 'dark', fixture: '', exists: false };
  const rows = FIELDS.map(([name, text, type]) => {
    let control;
    if (type === 'select') {
      control = h('select', { name }, h('option', { value: 'dark' }, 'dark'), h('option', { value: 'light' }, 'light'));
    } else {
      control = h('input', { name, type, autocomplete: 'off', value: type === 'checkbox' ? null : values[name] });
    }
    control.addEventListener('input', () => {
      values[name] = type === 'checkbox' ? control.checked : control.value;
    });
    return h('label', { class: type === 'checkbox' ? 'check' : null }, h('span', {}, text), control);
  });
  const form = h(
    'form',
    { class: 'screen-form', 'aria-label': 'Add a screen' },
    ...rows,
    h('button', { type: 'submit', class: 'solid', 'data-item': 'screen-submit' }, 'Draw it'),
    button('Cancel', 'screen-cancel', () => actions.cancelScreen?.()),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (values.title.trim()) {
      void actions.addScreen?.({ ...values, width: Number(values.width) || 1440 });
    }
  });
  return form;
}

/** The chat: each ask and answer names its screen and version. */
function chat(session, screens) {
  const title = (id) => screens.find((s) => s.id === id)?.title ?? id;
  const lines = (session.mockupChat ?? []).flatMap((c) => {
    const who = `${title(c.screen)} · v${c.version}`;
    return [
      c.ask ? h('li', { class: 'mockup-ask', 'data-who': 'owner' }, h('b', {}, `You on ${who}: `), c.ask) : null,
      c.answer
        ? h('li', { class: 'mockup-answer', 'data-who': 'designer' }, h('b', {}, `Designer on ${who}: `), c.answer)
        : null,
    ];
  });
  return h('ul', { class: 'mockup-chat', 'aria-label': 'Mockup chat' }, ...lines);
}

function changeBox(actions, screens, session) {
  const target = screens.find((s) => s.id === actions.selected) ?? screens[0];
  const input = h('input', {
    'data-item': 'mockup-change',
    autocomplete: 'off',
    maxlength: 8000,
    'aria-label': 'Say what to change on the selected mockup',
    placeholder: 'Say what to change on the selected mockup',
  });
  input.value = actions.text ?? '';
  input.addEventListener('input', () => actions.type?.(input.value));
  const busy = Boolean(actions.sending) || (session.mockups ?? []).some((m) => m.running);
  const form = h(
    'form',
    { class: 'answer-box change-box mockup-change' },
    h('span', { class: 'change-pill plan-chip' }, target?.title ?? 'No screen'),
    input,
    h(
      'button',
      { type: 'submit', class: 'solid', 'data-item': 'send-designer', disabled: busy },
      'Send to the designer',
    ),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (text && target && !busy) {
      void actions.send?.(text, target.id);
    }
  });
  return form;
}

function files(session, screens) {
  const names = screens
    .flatMap((s) => [`${s.id}.html`, `${s.id}.png`])
    .concat(screens.length > 0 ? ['checks.json'] : []);
  return h(
    'section',
    { class: 'mockup-files' },
    h('h2', {}, 'Files that will be stored'),
    h('ul', {}, ...names.map((n) => h('li', {}, h('code', {}, `docs/mockups/p<n>/${n}`)))),
  );
}

/** The checks of the selected mockup, under the cards. */
function selectedChecks(session, screens, actions) {
  const screen = screens.find((s) => s.id === actions.selected);
  const mockup = (session.mockups ?? []).find((m) => m.screen === screen?.id);
  return screen && mockup?.approved ? checksList(screen, mockup.checks, { ...actions, dropped: mockup.dropped }) : null;
}

/** The middle column: the tabs and, under Mockups, one card per screen. */
function middle(session, screens, actions) {
  const tab = actions.tab ?? 'mockups';
  const tabButton = (name, text) => {
    const el = h('button', { type: 'button', 'data-item': `tab:${name}`, 'aria-pressed': String(tab === name) }, text);
    el.addEventListener('click', () => actions.tabTo?.(name));
    return el;
  };
  const tabs = h(
    'div',
    { class: 'plan-toggle', role: 'group', 'aria-label': 'Middle column' },
    tabButton('tree', 'Design tree'),
    tabButton('mockups', `Mockups (${screens.length})`),
  );
  if (tab === 'tree') {
    const tree = actions.tree?.() ?? null;
    return h('section', { class: 'plan-mockups' }, tabs, tree);
  }
  const cards = screens.map((screen) =>
    mockupCard(screen, (session.mockups ?? []).find((m) => m.screen === screen.id) ?? { versions: [] }, actions),
  );
  const shown = screens.find((s) => s.id === actions.opened?.screen);
  const listed = screens.find((s) => s.id === actions.listed);
  return h(
    'section',
    { class: 'plan-mockups', 'aria-label': 'Mockups' },
    tabs,
    h('div', { class: 'mockup-cards' }, ...cards),
    listed
      ? versionsList(
          actions,
          listed,
          (session.mockups ?? []).find((m) => m.screen === listed.id),
        )
      : null,
    shown ? frame(actions, shown, actions.opened.v) : null,
    selectedChecks(session, screens, actions),
    actions.adding ? screenForm(actions) : button('Add a screen', 'add-screen', () => actions.openScreen?.()),
  );
}

/** The screens of `session` whose mockup is not approved. */
export function unapproved(session) {
  return (session.screens ?? []).filter(
    (s) => stateOf((session.mockups ?? []).find((m) => m.screen === s.id) ?? { versions: [] }) !== 'approved',
  );
}

/** The note of a repo whose `swarm.shot` cannot run the UI check. */
function noUiCheck(session) {
  if (!session.uiCheck || session.uiCheck.ready) {
    return null;
  }
  const why =
    session.uiCheck.missing.length === 6
      ? 'swarm.shot is missing'
      : `swarm.shot lacks ${session.uiCheck.missing.join(' ')}`;
  return h(
    'p',
    { class: 'plan-note mockup-no-ui-check', role: 'status' },
    `No UI check in this repo: ${why}. The mockups are committed and linked in the tickets, with no Mockup: line.`,
  );
}

/** Warning while a mockup is not approved. */
function warning(session, screens) {
  const open = unapproved({ ...session, screens });
  return open.length > 0
    ? h(
        'p',
        { class: 'draft-warn mockup-warning', role: 'status' },
        `${open.length} of ${screens.length} mockups are not approved: Create on the board stays off.`,
      )
    : null;
}

/**
 * The Mockups step: the left column (idea, chat and change box), the middle (tabs and cards) and the right (spec draft,
 * files, ticket preview and the warning). It has no box of its own: the three columns lay out in the grid of the view.
 */
export function mockupsStep(session, actions = {}) {
  const screens = session.screens ?? [];
  const left = h(
    'section',
    { class: 'plan-session mockup-chat-column' },
    actions.head?.() ?? null,
    h('p', { class: 'idea' }, session.idea ?? `Grill issue #${session.issue}`),
    chat(session, screens),
    changeBox(actions, screens, session),
  );
  const extra = [
    files(session, screens),
    h('p', { class: 'plan-note' }, `${(session.draft?.tickets ?? []).length} tickets in the preview.`),
    warning(session, screens),
    noUiCheck(session),
    actions.preview?.() ?? null,
  ];
  const right =
    actions.outline?.(...extra) ?? h('section', { class: 'plan-outline' }, h('h2', {}, 'Spec draft'), ...extra);
  return h('div', { class: 'mockups-step', 'data-step': 'mockups' }, left, middle(session, screens, actions), right);
}
