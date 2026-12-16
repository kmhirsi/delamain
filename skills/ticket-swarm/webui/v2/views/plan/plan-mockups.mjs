// The Mockups step of a plan session (SPEC 5.5, 5.12): the chat with the designer, one card per screen and the files
// that the step stores. `actions` is the state of the view and what it can do; every part of it is optional.
import { h } from '../../shell/dom.mjs';
import { checksList, coverage } from './plan-checks.mjs';
import { LENSES, lensView, signoffStrip, unsignedLenses } from './plan-lenses.mjs';
import { orb } from '../../shell/marks.mjs';

const query = (id, screen, v) =>
  `id=${encodeURIComponent(id)}&screen=${encodeURIComponent(screen)}&v=${encodeURIComponent(v)}`;

/** The newest version number of a mockup; 0 for none. */
export const latestOf = (mockup) => Math.max(0, ...(mockup?.versions ?? []).map((v) => v.version));

/** `to draw` (no version, no turn), `drawing`, `to approve`, `change asked` or `approved`. */
export function stateOf(mockup) {
  const latest = latestOf(mockup);
  if (mockup?.running) {
    return latest === 0 ? 'drawing' : 'change asked';
  }
  if (latest === 0) {
    return 'to draw';
  }
  return mockup.approved === latest ? 'approved' : 'to approve';
}

function button(text, item, click, { kind = null, off = false } = {}) {
  const el = h('button', { type: 'button', class: kind, 'data-item': item, disabled: off }, text);
  el.addEventListener('click', click);
  return el;
}

/** The tone of the chip of each state of a mockup: blue unless named here. */
const STATE_TONES = { approved: 'green', 'to approve': 'amber', 'change asked': 'amber' };

/** One card: the PNG, the title, `v<k> · <width> px`, the state chip, and Open, Versions and Approve. */
export function mockupCard(screen, mockup, actions = {}) {
  const version = latestOf(mockup);
  const state = stateOf(mockup);
  const selected = actions.selected === screen.id;
  const image = () => {
    const img = h('img', {
      class: 'mockup-png',
      alt: `${screen.title}, version ${version}`,
      src: `/plan/mockup.png?${query(actions.id, screen.id, version)}`,
    });
    // The HTML of a version can be saved while its render failed: say so, not a broken image.
    img.addEventListener('error', () =>
      img.replaceWith(
        h('div', { class: 'mockup-png no-png' }, 'No preview image was rendered. Open shows the mockup itself.'),
      ),
    );
    return img;
  };
  const picture =
    version > 0 && actions.id
      ? image()
      : state === 'to draw'
        ? h('div', { class: 'mockup-png to-draw' }, 'Not drawn yet')
        : h('div', { class: 'mockup-png drawing' }, orb({ role: 'designer', model: 'tier3', size: 48 }));
  const none = version === 0;
  const select = () => actions.select?.(screen.id);
  const card = h(
    'article',
    {
      class: 'mockup-card',
      'data-screen': screen.id,
      'data-component': screen.component ?? null,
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
      h('span', { class: 'chip mockup-state', 'data-tone': STATE_TONES[state] ?? 'blue', 'data-state': state }, state),
      h('span', { class: 'mockup-checks-count' }, coverage(mockup.checks)),
    ),
    h(
      'div',
      { class: 'mockup-actions' },
      button('Open', `open:${screen.id}`, () => actions.open?.(screen.id, version), { off: none }),
      button('Versions', `versions:${screen.id}`, () => actions.versions?.(screen.id), { off: none }),
      state === 'to draw'
        ? button('Draw', `draw:${screen.id}`, () => actions.draw?.(screen.id), {
            kind: 'primary',
            off: Boolean(actions.sending),
          })
        : null,
      state === 'approved' || state === 'to draw'
        ? null
        : button('Approve', `approve:${screen.id}`, () => actions.approve?.(screen.id, version), {
            kind: 'primary',
            off: none || state === 'change asked',
          }),
    ),
  );
  // A click on the card, not on one of its buttons, selects it, or lets go of it when it is the selected one.
  card.addEventListener('click', (e) => {
    if (!e.target?.closest?.('button')) {
      select();
    }
  });
  return card;
}

/** The iframe of one version: scripts run, no same origin, and the server's CSP allows no network. */
export function frame(actions, screen, v) {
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
export function screenForm(actions) {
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
    h('button', { type: 'submit', class: 'primary', 'data-item': 'screen-submit' }, 'Draw it'),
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

/**
 * The change box: on a lens tab it asks the planner to change the impact through that lens, else the designer to
 * change the selected mockup. On the UI lens a selected mockup goes to the designer.
 */
function changeBox(actions, screens, session) {
  const lens = LENSES.find(([name]) => name === actions.tab);
  // On the UI lens a selected mockup takes the change to the designer; with none selected it goes to the planner.
  const toDesigner = actions.tab === 'ui' && screens.some((s) => s.id === actions.selected);
  const onLens = Boolean(lens) && Boolean(session.impact) && !toDesigner;
  const target = screens.find((s) => s.id === actions.selected) ?? screens[0];
  const what = onLens ? 'Say what to change on this lens' : 'Say what to change on the selected mockup';
  const input = h('input', {
    'data-item': 'mockup-change',
    autocomplete: 'off',
    maxlength: 8000,
    'aria-label': what,
    placeholder: what,
  });
  input.value = actions.text ?? '';
  input.addEventListener('input', () => actions.type?.(input.value));
  const busy =
    Boolean(actions.sending) ||
    (onLens ? Boolean(session.impactRunning || actions.impacting) : (session.mockups ?? []).some((m) => m.running));
  const form = h(
    'form',
    { class: 'answer-box change-box mockup-change' },
    h('span', { class: 'chip', 'data-tone': 'blue' }, onLens ? `◎ ${lens[1]}` : (target?.title ?? 'No screen')),
    input,
    h(
      'button',
      { type: 'submit', class: 'primary', 'data-item': onLens ? 'send-planner' : 'send-designer', disabled: busy },
      onLens ? 'Send to the planner' : 'Send to the designer',
    ),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || busy) {
      return;
    }
    if (onLens) {
      void actions.impact?.(`On the ${lens[1]} lens: ${text}`);
    } else if (target) {
      void actions.send?.(text, target.id);
    }
  });
  return form;
}

/** `n` and `word`, plural unless one. */
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The weight of the contract, as `contractFile` of the server writes it: lean with no mockup, else what it holds. */
export function weightOf(screens) {
  const views = screens.filter((s) => !s.component).length;
  const parts = screens.length - views;
  if (screens.length === 0) {
    return 'lean, no screen';
  }
  return [`full, ${count(views, 'screen')}`, ...(parts > 0 ? [count(parts, 'component mockup')] : [])].join(', ');
}

/** The files of the contract that Create commits to `parent/<n>`: the lean three always, the screens when there are some. */
function files(session, screens) {
  const names = ['contract.md', 'story.md', 'impact.json']
    .concat(screens.length > 0 ? ['checks.json'] : [])
    .concat(screens.flatMap((s) => [`${s.id}.html`, `${s.id}.png`]));
  const weight = weightOf(screens);
  return h(
    'section',
    { class: 'mockup-files' },
    h('h2', {}, 'The contract'),
    h(
      'p',
      { class: 'plan-note' },
      `Weight: ${weight}. Create commits it to parent/<n> and every ticket names it; it holds while the parent is open.`,
    ),
    h('ul', {}, ...names.map((n) => h('li', {}, h('code', {}, `docs/mockups/p<n>/${n}`)))),
  );
}

/** The checks of the selected mockup, under the cards. */
function selectedChecks(session, screens, actions) {
  const screen = screens.find((s) => s.id === actions.selected);
  const mockup = (session.mockups ?? []).find((m) => m.screen === screen?.id);
  return screen && mockup?.approved ? checksList(screen, mockup.checks, { ...actions, dropped: mockup.dropped }) : null;
}

/** Whether tab `name` shows: UI needs screens. */
const tabShown = (screens, name) => screens.length > 0 || name !== 'ui';

/**
 * The tab shown: the one asked for when it shows, else UI for a plan with screens and Story for one with none. The
 * mockups are part of the UI lens, so an old `mockups` tab is UI.
 */
export function tabOf(session, asked) {
  const screens = session.screens ?? [];
  const named = asked === 'mockups' ? 'ui' : asked;
  return named && tabShown(screens, named) ? named : screens.length > 0 ? 'ui' : 'story';
}

/**
 * The screens with no version and no turn, such as the mockups of the components the impact added after the first
 * draw. Nothing draws them unasked: the bar says how many and its button starts one designer turn for each.
 */
export function undrawnBar(session, screens, actions = {}) {
  const undrawn = screens.filter(
    (s) => stateOf((session.mockups ?? []).find((m) => m.screen === s.id) ?? { versions: [] }) === 'to draw',
  );
  if (undrawn.length === 0) {
    return null;
  }
  const many = undrawn.length > 1;
  return h(
    'div',
    { class: 'mockup-undrawn', 'data-item': 'undrawn' },
    h(
      'span',
      {},
      `${undrawn.length} ${many ? 'mockups are' : 'mockup is'} not drawn yet: ${undrawn.map((s) => s.title).join(', ')}.`,
    ),
    button(many ? `Draw all ${undrawn.length}` : 'Draw it', 'draw-undrawn', () => actions.drawUndrawn?.(), {
      kind: 'primary',
      off: Boolean(actions.sending) || (session.mockups ?? []).some((m) => m.running),
    }),
  );
}

/** The screens of the UI lens: one card per screen, the versions, the open mockup, its checks and Add a screen. */
function screensPart(session, screens, actions) {
  const cards = screens.map((screen) =>
    mockupCard(screen, (session.mockups ?? []).find((m) => m.screen === screen.id) ?? { versions: [] }, actions),
  );
  const opened = screens.find((s) => s.id === actions.opened?.screen);
  const listed = screens.find((s) => s.id === actions.listed);
  return h(
    'div',
    { class: 'mockup-screens', 'aria-label': 'Mockups' },
    undrawnBar(session, screens, actions),
    h('div', { class: 'mockup-cards' }, ...cards),
    listed
      ? versionsList(
          actions,
          listed,
          (session.mockups ?? []).find((m) => m.screen === listed.id),
        )
      : null,
    opened ? frame(actions, opened, actions.opened.v) : null,
    selectedChecks(session, screens, actions),
    actions.adding ? screenForm(actions) : button('Add a screen', 'add-screen', () => actions.openScreen?.()),
  );
}

/**
 * The UI lens with the cards of the screens in it. With no impact yet it is the screens alone, so the mockups can be
 * drawn and approved meanwhile. The frame of the plan (`plan-frame.mjs`) shows it as its UI part.
 */
export function uiPart(session, actions) {
  const screens = session.screens ?? [];
  return !session.impact && !session.impactRunning && !actions.impacting
    ? h('div', { class: 'lens-ui-wait' }, lensView(session, actions, 'ui'), screensPart(session, screens, actions))
    : lensView(session, { ...actions, screens: () => screensPart(session, screens, actions) }, 'ui');
}

/** The middle column: the sign-off strip, the tabs and the tab shown. The UI lens holds the mockups. */
function middle(session, screens, actions) {
  const tab = actions.tab;
  const tabButton = (name, text) => {
    const el = h('button', { type: 'button', 'data-item': `tab:${name}`, 'aria-pressed': String(tab === name) }, text);
    el.addEventListener('click', () => actions.tabTo?.(name));
    return el;
  };
  const fileCount = (session.impact?.files ?? []).length;
  const counts = { story: null, code: fileCount || null, ui: screens.length || null };
  const tabs = h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': 'Middle column' },
    tabButton('tree', 'Design tree'),
    ...LENSES.filter(([name]) => tabShown(screens, name)).map(([name, text]) =>
      tabButton(name, counts[name] ? `${text} (${counts[name]})` : text),
    ),
  );
  const strip = signoffStrip(session, { ...actions, tab });
  const note = actions.note ? h('p', { class: 'plan-note lens-note', role: 'status' }, actions.note) : null;
  if (tab === 'tree') {
    const tree = actions.tree?.() ?? null;
    return h('section', { class: 'plan-mockups' }, strip, tabs, note, tree);
  }
  const shown = tab === 'ui' ? uiPart(session, actions) : lensView(session, actions, tab);
  return h('section', { class: 'plan-mockups', 'aria-label': 'Lenses' }, strip, tabs, note, shown);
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

/** Warning while a mockup is not approved or a lens is not signed off. */
function warning(session, screens) {
  const open = unapproved({ ...session, screens });
  const lenses = unsignedLenses({ ...session, screens }).map((lens) => LENSES.find(([name]) => name === lens)[1]);
  const said = [
    session.impact ? null : 'the contract has no impact yet: ask the planner for it',
    open.length > 0 ? `${open.length} of ${screens.length} mockups are not approved` : null,
    lenses.length > 0 ? `${lenses.join(', ')} ${lenses.length === 1 ? 'is' : 'are'} not signed off` : null,
  ].filter(Boolean);
  return said.length > 0
    ? h(
        'p',
        { class: 'banner draft-warn mockup-warning', role: 'status' },
        `${said.join('; ')}: Create on the board stays off.`,
      )
    : null;
}

/**
 * The Mockups step: the left column (idea, chat and change box), the middle (tabs and cards) and the right (spec draft,
 * files, ticket preview and the warning). It has no box of its own: the three columns lay out in the grid of the view.
 */
export function mockupsStep(session, given = {}) {
  const screens = session.screens ?? [];
  const actions = { ...given, tab: tabOf(session, given.tab) };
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
