import { lineDiff } from '../agents/agent-diff.mjs';
import { h } from '../../shell/dom.mjs';
import { failureOf } from '../../shell/failure.mjs';

const POLL_MS = 5000;
const FILES = { png: 'image', webm: 'video', txt: 'text' };
const BADGES = {
  running: { text: 'Demonstrating…', tone: 'blue' },
  PASS: { text: 'Passed', tone: 'green' },
  GAPS: { text: 'Gaps', tone: 'amber' },
  BLOCKED: { text: 'Blocked', tone: 'red' },
};
const kept = new Map();
const texts = new Map();

export function demoBadge(demo) {
  const badge = BADGES[demo];
  return badge ? h('span', { class: 'chip proof-badge', 'data-tone': badge.tone }, badge.text) : null;
}

export const demoHref = ({ parent, milestone, attempt }) =>
  `#feature/${parent}?${new URLSearchParams({
    lens: 'demo',
    ...(milestone !== 'pr' && { at: milestone }),
    ...(attempt && { attempt }),
  })}`;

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
    kind: FILES[name.split('.').pop().toLowerCase()] ?? 'other',
    url: `${base}/${encodeURIComponent(name)}`,
  }));
  return { status: side?.status ?? null, label: labelOf(side?.status, when), text: side?.text ?? null, files };
}

const KINDS = { place: 'Place', way: 'Way', story: 'Story', screen: 'Screen' };

export function agreedName(key) {
  const [kind, ...rest] = String(key).split(':');
  const name = rest.join(':').replace('>', ' to ');
  return KINDS[kind] ? `${KINDS[kind]} ${name}` : String(key);
}

export function contractOf(proof) {
  const list = Array.isArray(proof?.contract) ? proof.contract.filter((c) => c && typeof c.key === 'string') : [];
  if (list.length === 0) {
    return null;
  }
  return { total: list.length, shown: list.filter((c) => c.status === 'shown').length, items: list };
}

const agreedOf = (proof, id) =>
  (contractOf(proof)?.items ?? [])
    .filter((c) => c.scenario === id)
    .map((c) => ({ key: c.key, name: agreedName(c.key), status: c.status, note: c.note ?? null }));

export function proofModel(proof) {
  const base = proof ? folderUrl(proof) : '';
  return (proof?.scenarios ?? []).map((s) => ({
    agreed: agreedOf(proof, s.id),
    id: s.id,
    story: s.story,
    title: s.title,
    note: s.note ?? null,
    before: sideOf(s.before, 'before', base),
    after: sideOf(s.after, 'after', base),
  }));
}

const bare = (name) => name.replace(/-?(?:before|after)/u, '');

const filesIn = (side, kind) => side.files.filter((f) => f.kind === kind);

export function shotsOf({ before, after }) {
  const old = filesIn(before, 'image');
  const pairs = filesIn(after, 'image').map((now) => ({
    before: old.find((f) => bare(f.name) === bare(now.name)) ?? null,
    after: now,
  }));
  const used = new Set(pairs.map((pair) => pair.before));
  const alone = old.filter((f) => !used.has(f)).map((f) => ({ before: f, after: null }));
  return [...pairs, ...alone];
}

export const videosOf = ({ after, before }) => {
  return filesIn(after, 'video').length > 0 ? filesIn(after, 'video') : filesIn(before, 'video');
};

async function getJson(url) {
  const response = await fetch(url);
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.error ?? `${response.status} ${url}`);
  }
  return body;
}

async function read({ parent, milestone, attempt }) {
  const list = (await getJson(`/proofs?parent=${parent}`))[milestone] ?? [];
  const chosen = list.find((a) => a.attempt === attempt) ?? list.find((a) => !a.running) ?? null;
  const url =
    chosen && !chosen.running ? `${folderUrl({ parent, milestone, attempt: chosen.attempt })}/proof.json` : null;
  return { list, chosen, running: list.some((a) => a.running), proof: url ? await getJson(url) : null };
}

async function load(entry, at, again) {
  entry.busy = true;
  try {
    entry.data = await read(at);
    entry.error = null;
  } catch (error) {
    entry.error = failureOf(error);
  }
  entry.busy = false;
  entry.read = Date.now();
  entry.version += 1;
  again();
}

export function proofOf(at, { stamp = '', again }) {
  const id = [at.parent, at.milestone, at.attempt].join('/');
  const entry = kept.get(id) ?? { data: null, error: null, busy: false, read: 0, version: 0, stamp: null };
  kept.set(id, entry);
  const late = entry.data?.running && Date.now() - entry.read > POLL_MS;
  if (!entry.busy && (entry.stamp !== stamp || late)) {
    entry.stamp = stamp;
    void load(entry, at, again);
  }
  return { ...entry.data, version: entry.version, error: entry.error, loading: entry.version === 0 };
}

async function textOf(url) {
  if (!texts.has(url)) {
    const words = `(cannot read ${url})`;
    texts.set(
      url,
      fetch(url).then(
        (response) => (response.ok ? response.text() : words),
        () => words,
      ),
    );
  }
  return texts.get(url);
}

async function transcript(side) {
  const files = await Promise.all(side.files.filter((f) => f.kind === 'text').map((f) => textOf(f.url)));
  const parts = [side.text, ...files].filter((t) => typeof t === 'string' && t !== '');
  return parts.length > 0 ? parts.join('\n').replaceAll('\r\n', '\n').trimEnd() : null;
}

export async function proofDiff({ before, after }) {
  const [old, now] = await Promise.all([transcript(before), transcript(after)]);
  if (old === null && now === null) {
    return null;
  }
  const lines = lineDiff(old, now ?? '').map(({ text, mark }) => {
    const sign = { old: '- ', new: '+ ' }[mark] ?? '  ';
    return h('span', { 'data-mark': mark }, `${sign}${text}\n`);
  });
  return h('pre', { class: 'proof-diff', tabindex: 0, 'aria-label': 'Transcript diff' }, ...lines);
}
