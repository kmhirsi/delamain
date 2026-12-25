import { agentButton } from '../../shell/agent-button.mjs';
import { h } from '../../shell/dom.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { ask } from '../inspector/ticket-actions.mjs';

const FRESH_MS = 30e3;

const state = { root: null, at: 0, data: null, error: null, busy: null };

async function answerOf(response) {
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.error);
  }
  return body;
}

function load(root, redraw) {
  if (state.root === root && Date.now() - state.at < FRESH_MS) {
    return;
  }
  if (state.root !== root) {
    Object.assign(state, { data: null, error: null, busy: null });
  }
  Object.assign(state, { root, at: Date.now() });
  fetch('/private')
    .then(answerOf)
    .then(
      (data) => state.root === root && Object.assign(state, { data, error: null }),
      (error) => state.root === root && Object.assign(state, { error: failureOf(error) }),
    )
    .finally(redraw);
}

async function send(path, body, nav) {
  state.busy = path;
  nav.redraw();
  try {
    const headers = { 'content-type': 'application/json' };
    await answerOf(await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) }));
    Object.assign(state, { at: 0, error: null });
  } catch (error) {
    state.error = failureOf(error);
  }
  state.busy = null;
  nav.redraw();
}

function button(words, path, body, nav) {
  const el = h('button', { type: 'button', class: 'btn', disabled: state.busy === path }, words);
  el.addEventListener('click', () => !el.disabled && void send(path, body, nav));
  return el;
}

const banner = (tone, title, detail, act = null) =>
  h(
    'div',
    { class: 'banner', 'data-tone': tone, role: 'alert' },
    h('div', {}, h('b', {}, title), h('p', {}, detail)),
    act,
  );

const mapPrompt = ({ behind, added }) =>
  `Update my private map, docs/MAP.md: the code has moved ${behind} commits since it was written, and it does not mention ${added.join(', ')}. Read what is new before you describe it. docs/MAP.md is mine and git ignores it: never add it to git, change no tracked file and never push.`;

function banners(data, nav) {
  const lost = data.rows.find((row) => !row.ok && row.fix === 'guards');
  const { lag } = data;
  return [
    lost && banner('red', `${lost.title}.`, lost.detail, button('Put the check back', '/private/guards', {}, nav)),
    lag &&
      banner(
        'amber',
        `Your map is ${lag.behind} commits behind the code.`,
        `It does not mention ${lag.added.join(', ')}.`,
        agentButton('Update my map', mapPrompt(lag), nav.draft),
      ),
  ];
}

async function view(file) {
  let found;
  try {
    found = await answerOf(await fetch(`/private/file?path=${encodeURIComponent(file)}`));
  } catch (error) {
    found = { error: failureOf(error) };
  }
  const body = found.error ? h('p', {}, found.error) : h('pre', { class: 'fix-file' }, found.text);
  ask(file, [body], {});
}

const KINDS = {
  theirs: ['blue', 'theirs'],
  private: ['purple', 'private'],
  missing: ['amber', 'not written'],
};

function fileRow({ path, kind }) {
  const [tone, words] = KINDS[kind];
  let act = null;
  if (kind === 'private' && !path.endsWith('/')) {
    act = h('button', { type: 'button', class: 'btn' }, 'View');
    act.addEventListener('click', () => void view(path));
  }
  return h(
    'li',
    { class: 'pv-row' },
    h('code', { class: 'pv-grow' }, path),
    h('span', { class: 'chip', 'data-tone': tone }, words),
    act,
  );
}

const mark = (ok) => h('span', { class: 'chip', 'data-tone': ok ? 'green' : 'red' }, ok ? 'ok' : 'missing');

const keptRow = ({ ok, title, detail }) =>
  h(
    'li',
    { class: 'pv-row' },
    h('div', { class: 'pv-grow' }, h('b', {}, title), detail ? h('p', {}, detail) : null),
    mark(ok),
  );

function coAuthorRow(on, nav) {
  return h(
    'li',
    { class: 'pv-row' },
    h(
      'div',
      { class: 'pv-grow' },
      h('b', {}, on ? 'Commits carry an AI co-author line' : 'Commits carry no AI co-author line'),
      h('p', {}, 'Your colleagues see it on what you publish.'),
    ),
    button(on ? 'Turn off' : 'Turn on', '/private/co-author', { on: !on }, nav),
  );
}

function saved({ backup, ticketRepo }) {
  if (!backup) {
    return 'not saved yet';
  }
  if (!backup.ok) {
    return `not saved to ${ticketRepo}`;
  }
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(backup.at)) / 60e3));
  return `saved to ${ticketRepo} ${minutes < 90 ? `${minutes} min` : `${Math.round(minutes / 60)} h`} ago`;
}

const card = (title, about, rows) =>
  h(
    'section',
    { class: 'cd pv-card' },
    h('header', { class: 'pv-head' }, h('h3', {}, title), h('p', {}, about)),
    h('ul', { class: 'pv-list' }, ...rows),
  );

function nodesOf(nav) {
  const { data, error } = state;
  const failure = error ? banner('red', 'Delamain could not do that.', error) : null;
  if (!data) {
    return [failure ?? h('p', { class: 'health-wait' }, 'Reading your private files…')];
  }
  return [
    failure,
    ...banners(data, nav),
    h(
      'div',
      { class: 'pv-two' },
      card('Your files', saved(data), data.files.map(fileRow)),
      card('Kept out of their repo', 'checked before every push', [
        ...data.rows.map(keptRow),
        coAuthorRow(data.coAuthor, nav),
      ]),
    ),
  ];
}

export function privateHealth(model, nav) {
  if (!model?.webui?.private) {
    return { nodes: [], stamp: null };
  }
  load(model.webui.root ?? '', nav.redraw);
  const { data, error, busy } = state;
  const nodes = nodesOf(nav).filter(Boolean);
  return { nodes: [h('div', { class: 'pv-mine' }, ...nodes)], stamp: { data, error, busy } };
}
