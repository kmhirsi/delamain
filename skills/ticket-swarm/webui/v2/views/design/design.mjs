// The Design view of Web UI v2: the UI/UX journeys report of the repo (`npm run journeys` writes it to
// `.claude/journeys`), shown in a frame from `GET /journeys/index.html`, with a button that runs the journeys
// (`POST /journeys/run`). While a capture runs, the view reads `GET /journeys/status` every few seconds.
import { h } from '../../shell/dom.mjs';

/** The report's address. */
const REPORT = '/journeys/index.html';
/** How often the view reads the status while a capture runs. */
const POLL = 3000;

let timer = null;

async function status() {
  try {
    const response = await fetch('/journeys/status', { cache: 'no-store' });
    return response.ok ? await response.json() : { report: false, running: false };
  } catch {
    return { report: false, running: false };
  }
}

async function run() {
  const response = await fetch('/journeys/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  if (!response.ok && response.status !== 409) {
    throw new Error((await response.json()).error);
  }
}

/** The button and the line under the title. */
function bar(state, el) {
  const button = h(
    'button',
    { type: 'button', class: 'primary', disabled: state.running, 'data-act': 'run-journeys' },
    state.running ? 'Running journeys…' : 'Run journeys',
  );
  const note = h(
    'span',
    { class: 'muted' },
    state.running
      ? 'Capturing every story in a demo repo; this takes a few minutes.'
      : state.at
        ? `Report of ${new Date(state.at).toLocaleString()}.`
        : '',
  );
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await run();
    } catch (error) {
      note.textContent = `Could not start the journeys: ${error.message}`;
    }
    await render(el);
  });
  return h('div', { style: 'display: flex; align-items: center; gap: 12px' }, button, note);
}

/**
 * @param {HTMLElement} el
 */
export async function render(el) {
  clearTimeout(timer);
  const state = await status();
  const body = state.report
    ? h('iframe', {
        src: `${REPORT}?at=${encodeURIComponent(state.at ?? '')}`,
        title: 'UI/UX journeys report',
        style: 'flex: 1; width: 100%; min-height: 70vh; border: 0; background: #fff',
      })
    : h('p', { class: 'viz-empty' }, 'No journeys yet. Run them to capture the UI/UX journeys report.');
  el.replaceChildren(
    h(
      'section',
      { style: 'display: flex; flex-direction: column; height: 100%; gap: 8px; padding: 12px' },
      h('h2', {}, 'Design'),
      bar(state, el),
      body,
    ),
  );
  if (state.running) {
    timer = setTimeout(() => {
      if (el.isConnected && location.hash.startsWith('#design')) {
        void render(el);
      }
    }, POLL);
  }
}
