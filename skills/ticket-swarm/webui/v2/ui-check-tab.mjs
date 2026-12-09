// The UI check tab of the inspector (SPEC 5.3, 5.13): the last round of `ui-check.json`, the mockup and the built
// screen side by side, over each other or as changed pixels, and the list of checks.
import { h } from './dom.mjs';

const VIEWS = [
  ['side', 'Side by side'],
  ['overlay', 'Overlay'],
  ['diff', 'Changed pixels'],
];
const JUDGE = { dom: 'DOM', boxes: 'DOM boxes', vision: 'vision' };
const STATES = { pass: 'pass', fail: 'fail', waived: 'waived' };

const image = (src, alt) => h('img', { src, alt, loading: 'lazy' });

/** The money of a reviewer's cost, or an empty text. */
const money = (usd) => (typeof usd === 'number' ? `$${usd.toFixed(2)}` : '');

function head(data) {
  const who = data.reviewer;
  const parts = [who?.name, who?.model, money(who?.costUsd)].filter(Boolean);
  return h(
    'div',
    { class: 'uic-head' },
    h('span', { class: 'uic-chip', 'data-verdict': data.verdict }, `UI review · round ${data.round} · ${data.verdict}`),
    parts.length > 0 ? h('span', { class: 'muted' }, parts.join(' · ')) : null,
  );
}

function checkRow(check) {
  const state = STATES[check.state] ?? check.state;
  const detail = check.state === 'waived' ? check.reason : check.state === 'fail' ? check.found : null;
  return h(
    'li',
    { 'data-state': check.state },
    h('span', { class: 'uic-state' }, state),
    h('span', { class: 'uic-kind' }, check.kind),
    h('span', { class: 'uic-text' }, check.text),
    check.judge ? h('span', { class: 'uic-judge' }, JUDGE[check.judge] ?? check.judge) : null,
    detail ? h('span', { class: 'uic-found' }, detail) : null,
  );
}

/** The two panes for the view `view`: Mockup and Built, with the slider of the overlay. */
function panes(screen, view, theme, round) {
  const built = screen.shots[theme];
  const mock = screen.mockup;
  const left = h(
    'figure',
    { 'data-pane': 'mockup' },
    h('figcaption', {}, `Mockup · ${mock.path ?? ''}${mock.version ? ` · v${mock.version}` : ''}`),
    mock.png ? image(mock.png, 'Mockup') : h('p', { class: 'muted' }, 'No mockup PNG.'),
  );
  const right = h(
    'figure',
    { 'data-pane': 'built' },
    h('figcaption', {}, `Built · round ${round} · ${screen.width ?? '?'} px · ${theme}`),
    built ? image(built, 'Built') : h('p', { class: 'muted' }, 'No shot.'),
  );
  if (view === 'side') {
    return h('div', { class: 'uic-panes', 'data-view': view }, left, right);
  }
  if (view === 'overlay') {
    const top = built ? image(built, 'Built over the mockup') : h('p', { class: 'muted' }, 'No shot.');
    const slider = h('input', {
      type: 'range',
      min: '0',
      max: '100',
      value: '50',
      'aria-label': 'Overlay',
      'data-act': 'ui-check:slider',
    });
    const stack = h('div', { class: 'uic-stack' }, mock.png ? image(mock.png, 'Mockup') : null, top);
    top.style.opacity = '0.5';
    slider.addEventListener('input', () => {
      top.style.opacity = String(Number(slider.value) / 100);
    });
    return h('div', { class: 'uic-panes', 'data-view': view }, stack, slider);
  }
  const stack = h(
    'div',
    { class: 'uic-stack uic-diff' },
    mock.png ? image(mock.png, 'Mockup') : null,
    built ? image(built, 'Built') : null,
  );
  return h('div', { class: 'uic-panes', 'data-view': view }, stack);
}

const button = (label, on, act, click) => {
  const b = h('button', { type: 'button', 'aria-pressed': String(on), 'data-act': act }, label);
  b.addEventListener('click', click);
  return b;
};

/**
 * The UI check tab for `data`, the result of `GET /ticket/ui-check`. `actions` is `{ onPick?(screenId) }`, called
 * when the owner picks another screen.
 */
export function uiCheckTab(data, actions = {}) {
  if (!data) {
    return h('div', { class: 'uic' }, h('p', { class: 'muted' }, 'No UI check yet.'));
  }
  const root = h('div', { class: 'uic' });
  const ui = { screen: data.screens[0]?.id, view: 'side', theme: null };
  const draw = () => {
    const screen = data.screens.find((s) => s.id === ui.screen) ?? data.screens[0];
    const themes = ['dark', 'light'].filter((t) => screen?.shots?.[t]);
    const theme = themes.includes(ui.theme) ? ui.theme : themes.includes(screen?.theme) ? screen.theme : themes[0];
    const picker =
      data.screens.length > 1
        ? h(
            'div',
            { class: 'uic-bar', role: 'group', 'aria-label': 'Screen' },
            ...data.screens.map((s) =>
              button(s.id, s.id === screen.id, `ui-check:screen-${s.id}`, () => {
                ui.screen = s.id;
                actions.onPick?.(s.id);
                draw();
              }),
            ),
          )
        : null;
    const views = h(
      'div',
      { class: 'uic-bar', role: 'group', 'aria-label': 'View' },
      ...VIEWS.map(([id, label]) =>
        button(label, ui.view === id, `ui-check:view-${id}`, () => {
          ui.view = id;
          draw();
        }),
      ),
      themes.length > 1
        ? h(
            'span',
            { class: 'uic-themes', role: 'group', 'aria-label': 'Theme' },
            ...themes.map((t) =>
              button(t, t === theme, `ui-check:theme-${t}`, () => {
                ui.theme = t;
                draw();
              }),
            ),
          )
        : null,
    );
    const checks = screen?.checks ?? [];
    const passed = checks.filter((c) => c.state === 'pass').length;
    // `replaceChildren` turns a null into the text "null".
    root.replaceChildren(
      ...[
        head(data),
        picker,
        views,
        screen ? panes(screen, ui.view, theme, data.round) : null,
        h('p', { class: 'uic-count' }, `${passed} of ${checks.length} checks pass`),
        h('ul', { class: 'uic-checks' }, ...checks.map(checkRow)),
      ].filter(Boolean),
    );
  };
  draw();
  return root;
}
