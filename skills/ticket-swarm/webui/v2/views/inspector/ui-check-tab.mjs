// The UI check tab of the inspector (SPEC 5.3, 5.13): the last round of `ui-check.json`, the mockup and the built
// screen side by side, over each other or as changed pixels, and the list of checks.
import { h } from '../../shell/dom.mjs';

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
    h(
      'span',
      { class: 'chip', 'data-tone': data.verdict === 'FAIL' ? 'red' : 'green', 'data-verdict': data.verdict },
      `UI review · round ${data.round} · ${data.verdict}`,
    ),
    parts.length > 0 ? h('span', { class: 'muted' }, parts.join(' · ')) : null,
  );
}

const button = (label, on, act, click) => {
  const b = h('button', { type: 'button', class: 'toggle', 'aria-pressed': String(on), 'data-act': act }, label);
  b.addEventListener('click', click);
  return b;
};

function checkRow(check, onWaive) {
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
    onWaive
      ? button(check.state === 'waived' ? 'Change waiver' : 'Waive', false, `ui-check:waive-${check.id}`, () =>
          onWaive(check),
        )
      : null,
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

/**
 * The UI check tab for `data`, the result of `GET /ticket/ui-check`. `actions` is `{ onPick?(screenId),
 * accept?(screenId), waive?(screenId, checkId, reason) }`: `onPick` is called when the owner picks another screen;
 * `accept` and `waive` post after a confirm and resolve when the server did it, and the tab then shows the new state.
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
    const bar = [];
    if (screen && actions.accept) {
      bar.push(
        button(
          screen.accepted ? 'Accepted as the new mockup' : 'Accept as the new mockup',
          false,
          'ui-check:accept',
          async () => {
            if (
              !globalThis.confirm?.(
                `Accept the built ${screen.id} as the new mockup? The next review compares against it.`,
              )
            ) {
              return;
            }
            const done = await actions.accept(screen.id);
            screen.accepted = true;
            if (done?.version) {
              screen.mockup = { ...screen.mockup, version: String(done.version) };
            }
            draw();
          },
        ),
      );
    }
    const waive = actions.waive
      ? async (check) => {
          const reason = globalThis.prompt?.(`Why waive "${check.text}"?`, check.reason ?? '')?.trim();
          if (
            !reason ||
            !globalThis.confirm?.(`Waive this check from the next review?
${check.text}
${reason}`)
          ) {
            return;
          }
          await actions.waive(screen.id, check.id, reason);
          Object.assign(check, { state: 'waived', reason });
          draw();
        }
      : null;
    const passed = checks.filter((c) => c.state === 'pass').length;
    // `replaceChildren` turns a null into the text "null".
    root.replaceChildren(
      ...[
        head(data),
        picker,
        views,
        bar.length > 0 ? h('div', { class: 'uic-bar' }, ...bar) : null,
        screen ? panes(screen, ui.view, theme, data.round) : null,
        h('p', { class: 'uic-count' }, `${passed} of ${checks.length} checks pass`),
        h('ul', { class: 'uic-checks' }, ...checks.map((c) => checkRow(c, c.kind ? waive : null))),
      ].filter(Boolean),
    );
  };
  draw();
  return root;
}
