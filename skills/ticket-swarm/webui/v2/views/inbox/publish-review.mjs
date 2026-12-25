import { banner } from '../../shell/banner.mjs';
import { h } from '../../shell/dom.mjs';
import { failureOf } from '../../shell/failure.mjs';

const AGAIN_MS = 1500;
const CLEAN = 'No ticket number, board link or private path found.';
const reviews = new Map();

const fresh = () => ({
  data: null,
  loading: false,
  error: null,
  edit: null,
  busy: false,
  asked: false,
  sending: false,
  stamp: 0,
});

function reviewOf(parent) {
  if (!reviews.has(parent)) {
    reviews.set(parent, fresh());
  }
  return reviews.get(parent);
}

export const reviewStamp = (parent) => reviewOf(parent).stamp;

export function justSent(parent) {
  const { sending, data } = reviewOf(parent);
  return sending || data?.record?.state === 'published';
}

async function answerOf(response) {
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.error);
  }
  return body;
}

function changed(one, nav) {
  one.stamp += 1;
  nav.redraw();
}

async function send(path, body) {
  const headers = { 'content-type': 'application/json' };
  return answerOf(await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) }));
}

async function load(parent, nav) {
  const one = reviewOf(parent);
  one.loading = true;
  try {
    one.data = await answerOf(await fetch(`/private/publish?parent=${parent}`));
  } catch (error) {
    one.error = failureOf(error);
  }
  one.loading = false;
  const { record, job } = one.data ?? {};
  if (one.data && !record && !job && !one.asked) {
    await prepare(parent, nav, {});
    return;
  }
  if (job?.running) {
    setTimeout(() => void load(parent, nav), AGAIN_MS);
  }
  changed(one, nav);
}

async function prepare(parent, nav, edits) {
  const one = reviewOf(parent);
  Object.assign(one, { asked: true, error: null, edit: null, busy: true });
  changed(one, nav);
  try {
    await send('/private/publish/prepare', { parent, ...edits });
  } catch (error) {
    one.error = failureOf(error);
  }
  one.busy = false;
  await load(parent, nav);
}

async function approve(parent, nav) {
  const one = reviewOf(parent);
  Object.assign(one, { busy: true, sending: true, error: null });
  changed(one, nav);
  try {
    await send('/private/publish/approve', { parent, code: one.data.record.code });
  } catch (error) {
    one.error = failureOf(error);
  }
  one.busy = false;
  await load(parent, nav);
  one.sending = false;
}

function button(label, { primary = false, disabled = false, click }) {
  const el = h('button', { type: 'button', class: primary ? 'btn primary' : 'btn', disabled }, label);
  el.addEventListener('click', () => !el.disabled && click());
  return el;
}

const tag = (words) => h('span', { class: 'chip', 'data-tone': 'purple' }, words);

const card = (head, ...rows) =>
  h('section', { class: 'cd' }, h('header', { class: 'pv-head' }, ...head), h('ul', { class: 'pv-list' }, ...rows));

const row = (...parts) => h('li', { class: 'pv-row' }, ...parts);

const grow = (...parts) => h('span', { class: 'pv-grow' }, ...parts);

function fileCard(record, stats) {
  const rows = record.files.map(({ file, status }) => {
    const { added = 0, removed = 0 } = stats[file] ?? {};
    return row(
      h('code', { class: 'pv-grow' }, file),
      status === 'D' ? h('span', { class: 'pv-about' }, 'deleted') : null,
      added ? h('span', { class: 'pv-added' }, `+${added}`) : null,
      removed ? h('span', { class: 'pv-removed' }, `-${removed}`) : null,
    );
  });
  const where = h(
    'span',
    { class: 'pv-end' },
    'branch ',
    h('code', {}, record.name),
    ' into ',
    h('code', {}, record.into),
  );
  return card([h('h3', {}, record.title), where], ...rows);
}

function field(label, name, value, one, control = 'input') {
  const el = h(control, control === 'input' ? { name, type: 'text', value } : { name, rows: '5' });
  el.value = value;
  el.addEventListener('input', () => {
    one.edit[name] = el.value;
  });
  return h('label', { class: 'field' }, h('span', {}, label), el);
}

function editor(parent, one, nav) {
  return h(
    'section',
    { class: 'cd pv-edit' },
    field('Pull request title', 'title', one.edit.title, one),
    field('Branch name', 'name', one.edit.name, one),
    field('Description', 'body', one.edit.body, one, 'textarea'),
    h(
      'div',
      { class: 'pv-foot' },
      button('Cancel', {
        click: () => {
          one.edit = null;
          changed(one, nav);
        },
      }),
      button('Save and check again', { primary: true, click: () => void prepare(parent, nav, one.edit) }),
    ),
  );
}

function commitCard(parent, one, nav) {
  if (one.edit) {
    return editor(parent, one, nav);
  }
  const { record } = one.data;
  const edit = button('Edit', {
    click: () => {
      one.edit = { title: record.title, name: record.name, body: record.body };
      changed(one, nav);
    },
  });
  return card(
    [h('h3', {}, 'Commits and description'), h('span', { class: 'pv-end' }, edit)],
    ...record.commits.map(({ subject }) => row(h('code', { class: 'pv-grow' }, subject))),
    record.body ? row(h('pre', { class: 'pv-grow pv-body' }, record.body)) : null,
    record.findings.length === 0 ? row(h('span', { class: 'pv-grow pv-about' }, CLEAN)) : null,
  );
}

function heldCard(held) {
  return card(
    [h('h3', {}, 'Held back'), h('span', { class: 'pv-end' }, 'saved to your repo instead')],
    ...held.map((file) =>
      row(h('code', { class: 'pv-grow' }, file), h('span', { class: 'pv-about' }, 'changed here'), tag('private')),
    ),
    row(grow(h('span', { class: 'pv-about' }, 'Tickets, costs and agent logs')), tag('private')),
  );
}

function actions(parent, one, nav) {
  const { record, job } = one.data;
  const running = one.busy || Boolean(job?.running);
  const again = button(running ? 'Checking…' : 'Check again', {
    disabled: running,
    click: () => void prepare(parent, nav, {}),
  });
  const leave = button(record?.state === 'published' ? 'Back to the map' : 'Not yet', { click: () => nav.go('#map') });
  if (!record) {
    return h('div', { class: 'pv-foot' }, leave, again);
  }
  const open = record.pr && record.tip === record.pushed && record.state !== 'review';
  const main = open
    ? h(
        'a',
        { class: 'button primary', href: record.pr.url, target: '_blank', rel: 'noopener noreferrer' },
        'Open on GitHub',
      )
    : button(record.pr ? 'Update the pull request' : 'Open the pull request', {
        primary: true,
        disabled: running || record.findings.length > 0 || Boolean(one.edit),
        click: () => void approve(parent, nav),
      });
  return h('div', { class: 'pv-foot' }, leave, h('span', { class: 'pv-acts' }, again, main));
}

function notes(one) {
  const { record, job } = one.data ?? {};
  const failed = one.error ?? job?.error;
  return [
    failed ? banner('red', 'Delamain could not do that.', failed) : null,
    job?.running || one.busy
      ? banner('blue', 'Checking what would be sent.', 'This can take a few minutes. Nothing is pushed.')
      : null,
    record?.findings.length > 0
      ? banner(
          'red',
          'Nothing can be published yet: something of yours would show.',
          record.findings.map(({ where, what }) => `${where}: ${what}`),
        )
      : null,
    record?.state === 'closed' ? banner('amber', 'The pull request was closed without a merge.') : null,
    record?.state === 'published' ? banner('blue', 'The pull request is open.', record.pr.url) : null,
  ];
}

export function publishReview(parent, nav) {
  const one = reviewOf(parent);
  if (!one.data && !one.loading && !one.error) {
    void load(parent, nav);
  }
  const { record, sharedRepo, stats, held } = one.data ?? {};
  return h(
    'article',
    { class: 'inbox-detail pv' },
    h('h1', {}, 'What your colleagues will see'),
    h(
      'p',
      { class: 'pv-sub' },
      'Shown before Delamain opens a pull request on ',
      h('code', {}, sharedRepo ?? 'the shared repo'),
      '. Nothing is pushed until you approve.',
    ),
    ...notes(one).filter(Boolean),
    record ? fileCard(record, stats) : null,
    record ? h('div', { class: 'pv-two' }, commitCard(parent, one, nav), heldCard(held)) : null,
    one.data ? actions(parent, one, nav) : null,
  );
}
