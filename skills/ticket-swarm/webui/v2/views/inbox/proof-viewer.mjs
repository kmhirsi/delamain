// The Proof viewer of Web UI v2: a modal with the proof of a demo, one row per scenario with `before | after`,
// and the gaps with their tickets. The import has no DOM access, so Node can test it.
import { lineDiff } from '../agents/agent-diff.mjs';
import { h } from '../../shell/dom.mjs';
import { failureOf } from '../../shell/failure.mjs';

/** How often a viewer with a running demo reads again. */
const POLL_MS = 5000;

const KINDS = { png: 'image', webm: 'video', txt: 'text' };

/** The words and tone of the badge of a demo: `running`, or a verdict. */
const BADGES = {
  running: { text: 'Demonstrating…', tone: 'blue' },
  PASS: { text: 'Passed', tone: 'green' },
  GAPS: { text: 'Gaps', tone: 'amber' },
  BLOCKED: { text: 'Blocked', tone: 'red' },
};

/** The badge of the demo of a milestone; null with none. */
export function demoBadge(demo) {
  const badge = BADGES[demo];
  return badge ? h('span', { class: 'chip proof-badge', 'data-tone': badge.tone }, badge.text) : null;
}

const folderUrl = ({ parent, milestone, attempt }) => `/proof/p${parent}/${milestone}-${attempt}`;

function labelOf(status, when) {
  if (status === 'not-present') {
    return when === 'before' ? 'not present before' : 'not present';
  }
  return status === 'failed' ? 'failed' : null;
}

function sideOf(side, when, base) {
  const files = (side?.files ?? []).map((name) => ({
    name,
    kind: KINDS[name.split('.').pop().toLowerCase()] ?? 'other',
    url: `${base}/${encodeURIComponent(name)}`,
  }));
  return { status: side?.status ?? null, label: labelOf(side?.status, when), text: side?.text ?? null, files };
}

/** The rows the viewer draws for a proof record: one per scenario, each with its two sides. */
export function proofModel(proof) {
  const base = proof ? folderUrl(proof) : '';
  return (proof?.scenarios ?? []).map((s) => ({
    id: s.id,
    story: s.story,
    title: s.title,
    note: s.note ?? null,
    before: sideOf(s.before, 'before', base),
    after: sideOf(s.after, 'after', base),
  }));
}

/** What opens the proof of Human ticket `n` of `parent`: the proof its Inbox item shows, else its own. */
export function humanProof(model, parent, n) {
  const item = model?.inbox?.find((i) => i.id === `p${parent}|human-${n}`);
  const milestone = item?.answers?.find((a) => a.action.proof)?.action.proof.milestone ?? `human-${n}`;
  return { parent, milestone, demo: item?.demo ?? null };
}

// --- the transcripts -----------------------------------------------------------------------------------

async function textOf(url) {
  try {
    const response = await fetch(url);
    return response.ok ? await response.text() : `(cannot read ${url})`;
  } catch {
    return `(cannot read ${url})`;
  }
}

/** The transcript of a side: its text and its `.txt` files; null with none. */
async function transcript(side) {
  const files = await Promise.all(side.files.filter((f) => f.kind === 'text').map((f) => textOf(f.url)));
  const parts = [side.text, ...files].filter((t) => typeof t === 'string' && t !== '');
  return parts.length > 0 ? parts.join('\n').replaceAll('\r\n', '\n').trimEnd() : null;
}

function diffBlock(before, after) {
  const lines = lineDiff(before, after ?? '').map(({ text, mark }) => {
    const sign = { old: '- ', new: '+ ' }[mark] ?? '  ';
    return h('span', { 'data-mark': mark }, `${sign}${text}\n`);
  });
  return h('pre', { class: 'proof-diff', tabindex: 0, 'aria-label': 'Transcript diff' }, ...lines);
}

/** Adds the diff of the two transcripts to `row` once their files are read. */
async function addDiff(row, { before, after }) {
  const [old, now] = await Promise.all([transcript(before), transcript(after)]);
  if (old !== null || now !== null) {
    row.append(diffBlock(old, now));
  }
}

// --- the rows -------------------------------------------------------------------------------------------

function image(file, alt) {
  const button = h(
    'button',
    { type: 'button', class: 'proof-zoom', 'aria-pressed': 'false', title: 'Click to zoom' },
    h('img', { src: file.url, alt }),
  );
  button.addEventListener('click', () => {
    button.setAttribute('aria-pressed', button.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
  });
  return button;
}

function media(file, alt) {
  if (file.kind === 'image') {
    return image(file, alt);
  }
  if (file.kind === 'video') {
    return h('video', { src: file.url, controls: true, preload: 'metadata', 'aria-label': alt });
  }
  return file.kind === 'text' ? null : h('a', { href: file.url, target: '_blank', rel: 'noopener' }, file.name);
}

function column(name, side, title) {
  return h(
    'figure',
    { class: 'proof-side', 'data-side': name },
    h('figcaption', {}, name),
    side.label ? h('p', { class: 'proof-label' }, side.label) : null,
    ...side.files.map((f) => media(f, `${title}, ${name}`)),
  );
}

function scenario(row, waits) {
  const el = h(
    'section',
    { class: 'proof-row', 'data-scenario': row.id },
    h('h3', {}, row.title),
    h('p', { class: 'proof-story' }, row.story),
    row.note ? h('p', { class: 'proof-note' }, row.note) : null,
    h('div', { class: 'proof-sides' }, column('before', row.before, row.title), column('after', row.after, row.title)),
  );
  waits.push(addDiff(el, row));
  return el;
}

/** The gaps, each with a link to its ticket when `tickets` (in the order of the gaps) names it. */
function gapList(parent, gaps, tickets, leave) {
  const items = gaps.map((gap, i) => {
    const n = gap.ticket ?? tickets?.[i];
    const link = n ? h('a', { href: `#feature/${parent}?sel=${n}` }, `#${n}`) : null;
    link?.addEventListener('click', leave);
    return h(
      'li',
      {},
      h('b', {}, gap.problem),
      ' ',
      link,
      h('p', {}, `${gap.size} · ${gap.planned} · ${gap.story}`),
      h('p', { class: 'proof-note' }, gap.evidence),
    );
  });
  return h('section', { class: 'proof-gaps' }, h('h3', {}, 'Gaps'), h('ul', {}, ...items));
}

// --- the viewer -----------------------------------------------------------------------------------------

/** The viewer that is open; null with none. */
let open = null;

function close() {
  if (!open) {
    return;
  }
  const { dialog } = open;
  clearTimeout(open.timer);
  open = null;
  dialog.close?.();
  dialog.remove();
}

/** Keeps Tab in the dialog: from the last control it goes to the first, and back. */
function trap(dialog, event) {
  const controls = [...dialog.querySelectorAll('button, [href], select, video, [tabindex="0"]')].filter(
    (el) => !el.disabled,
  );
  const edge = event.shiftKey ? controls[0] : controls.at(-1);
  if (controls.length > 0 && (document.activeElement === edge || document.activeElement === dialog)) {
    event.preventDefault();
    (event.shiftKey ? controls.at(-1) : controls[0]).focus();
  }
}

function keys(dialog, event) {
  // The keys of the viewer do not reach the page below it.
  event.stopPropagation();
  if (event.key === 'Tab') {
    trap(dialog, event);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    const zoomed = dialog.querySelector('.proof-zoom[aria-pressed="true"]');
    if (zoomed) {
      zoomed.setAttribute('aria-pressed', 'false');
    } else {
      close();
    }
  }
}

function frame(parent, milestone) {
  const dialog = h('dialog', { class: 'dialog proof', 'aria-label': `Proof of #${parent} (${milestone})` });
  dialog.addEventListener('keydown', (event) => keys(dialog, event));
  // A click on the dialog itself is a click on the backdrop: the box fills the dialog.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      close();
    }
  });
  dialog.addEventListener('close', () => {
    if (open?.dialog === dialog) {
      close();
    }
  });
  return dialog;
}

async function getJson(url) {
  const response = await fetch(url);
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.error ?? `${response.status} ${url}`);
  }
  return body;
}

async function demonstrate(view) {
  view.error = null;
  try {
    const response = await fetch('/demo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ parent: view.parent, at: view.milestone }),
    });
    if (!response.ok) {
      throw new Error((await response.json()).error);
    }
    // The new attempt is the one to follow. Its record may take a moment to be there.
    view.attempt = undefined;
    view.starting = Date.now() + 3 * POLL_MS;
  } catch (error) {
    view.error = failureOf(error);
  }
  view.seen = null;
  await load(view);
}

function picker(view, list, chosen) {
  const options = list.map((a) =>
    h(
      'option',
      { value: a.attempt, selected: a.attempt === chosen?.attempt },
      `Attempt ${a.attempt} · ${a.running ? 'running' : a.verdict}`,
    ),
  );
  const select = h('select', { 'aria-label': 'Attempt' }, ...options);
  select.value = String(chosen?.attempt ?? '');
  select.addEventListener('change', () => {
    view.attempt = Number(select.value);
    void load(view);
  });
  return list.length > 0 ? select : null;
}

function header(view, { list, chosen, running }) {
  const demo = h('button', { type: 'button', class: 'primary', disabled: running }, 'Demonstrate now');
  demo.addEventListener('click', () => {
    demo.disabled = true;
    void demonstrate(view);
  });
  const shut = h('button', { type: 'button', class: 'ghost', 'aria-label': 'Close', title: 'Close (Esc)' }, '✕');
  shut.addEventListener('click', close);
  return h(
    'header',
    { class: 'proof-head' },
    h('h2', {}, `Proof of #${view.parent}`),
    h('span', { class: 'proof-milestone' }, view.milestone),
    picker(view, list, chosen),
    chosen?.head ? h('span', { class: 'ref', title: chosen.head }, chosen.head.slice(0, 7)) : null,
    demoBadge(running ? 'running' : chosen?.verdict),
    h('span', { class: 'grow' }),
    demo,
    shut,
  );
}

/** Draws what was read; the same data stays, so a video goes on playing. Resolves once the diffs are in. */
async function draw(view, data) {
  const seen = JSON.stringify([data, view.error]);
  if (view.seen === seen) {
    return;
  }
  view.seen = seen;
  const { proof, chosen, running } = data;
  const waits = [];
  const rows = proofModel(proof).map((row) => scenario(row, waits));
  const reason = proof?.reason ?? null;
  const empty = running ? 'The demo runs. Its proof shows here when it ends.' : 'No proof yet.';
  const body = h(
    'div',
    { class: 'proof-body' },
    view.error ? h('p', { class: 'proof-error', role: 'alert' }, view.error) : null,
    reason ? h('p', { class: 'proof-reason' }, reason) : null,
    proof ? null : h('p', {}, empty),
    ...rows,
    proof?.gaps?.length > 0 ? gapList(view.parent, proof.gaps, chosen?.tickets, close) : null,
  );
  view.dialog.replaceChildren(h('div', { class: 'proof-box' }, header(view, data), body));
  // A new draw drops the focused control: the focus stays in the viewer.
  if (view.dialog.contains?.(document.activeElement) === false) {
    view.dialog.querySelector('.proof-head .ghost')?.focus();
  }
  await Promise.all(waits);
}

async function read(view) {
  const list = (await getJson(`/proofs?parent=${view.parent}`))[view.milestone] ?? [];
  const chosen = list.find((a) => a.attempt === view.attempt) ?? list[0] ?? null;
  const starting = view.starting > Date.now() && !list.some((a) => a.running);
  const running = starting || Boolean(chosen?.running);
  const url = chosen && !chosen.running ? `${folderUrl({ ...view, attempt: chosen.attempt })}/proof.json` : null;
  return { list, chosen, running, proof: url ? await getJson(url) : null };
}

/** Reads the proof of the viewer and draws it; it reads again while a demo runs. */
async function load(view) {
  clearTimeout(view.timer);
  const turn = (view.turn = (view.turn ?? 0) + 1);
  let data;
  try {
    data = await read(view);
  } catch (error) {
    view.error = failureOf(error);
    data = { list: [], chosen: null, running: false, proof: null };
  }
  if (open !== view || view.turn !== turn) {
    return;
  }
  if (data.running || data.list.some((a) => a.running)) {
    view.timer = setTimeout(() => void load(view), POLL_MS);
    view.timer.unref?.();
  }
  await draw(view, data);
}

/**
 * Opens the viewer on the proof of `milestone` of parent `parent`: attempt `attempt`, else the newest one.
 * @param {{ parent: number, milestone: string, attempt?: number }} at
 */
export async function openProof({ parent, milestone, attempt }) {
  close();
  const dialog = frame(parent, milestone);
  open = { dialog, parent, milestone, attempt };
  const view = open;
  dialog.append(h('div', { class: 'proof-box' }, h('div', { class: 'proof-body' }, h('p', {}, 'Loading'))));
  document.body.append(dialog);
  dialog.showModal?.();
  await load(view);
}
