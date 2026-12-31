import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { renameRetry } from '../../runner/interface-files.mjs';

const KEEP = 20;
const EARLIER_MOST = 5;
const FEED_MOST = 60;
const EVENTS_MOST = 5000;

export const RUNS_FILE = path.join('.claude', 'design-spec-runs.json');

const PLAN = [
  ['list', 'List the files', 'Every file git knows, less those the config and the not-product rule leave out'],
  ['stacks', 'Find the stacks', 'Which UI toolkits the code uses: CSS and markup, Tailwind, native, the command line'],
  ['values', 'Read the values', 'Each colour, size, space, font and radius the UI files declare or write by hand'],
  ['census', 'Census the pages', 'Each component and rule of the web pages, and the rules written twice'],
  ['infer', 'Infer the tokens', 'The named tokens, their scales, the near duplicates and the values written by hand'],
  ['grade', 'Grade the spec', 'Each check scored and weighed into a letter'],
];

export const VERDICTS = {
  clean: 'Clean',
  'needs-work': 'Needs work',
  failing: 'Failing',
  unreadable: 'Unreadable',
  unstyled: 'Unstyled',
  'no-ui': 'No user interface',
};

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const tail = (file) => {
  const parts = file.split('/');
  return parts.length > 3 ? `…/${parts.slice(-3).join('/')}` : file;
};

const DETAIL = {
  list: (e) => `${e.scanned} of ${plural(e.listed, 'file')} to read · ${e.excluded} left out`,
  stacks: (e) =>
    e.stacks.length === 0 ? 'No UI toolkit found' : e.stacks.map((s) => `${s.label} · ${s.files}`).join(' · '),
  values: (e) => `${plural(e.values, 'value')} in ${plural(e.read, 'file')} of ${e.scanned}`,
  census: (e) =>
    e.skipped
      ? 'No web pages: left out'
      : `${plural(e.components, 'component')} · ${plural(e.rules, 'rule')} · ${e.duplicates} written twice`,
  infer: (e) => `${plural(e.tokens, 'token')} · ${e.near} near duplicates · ${e.literals} written by hand`,
  grade: (e) => `${e.letter ?? '-'} · ${e.score ?? '-'} · ${VERDICTS[e.verdict] ?? e.verdict}`,
};

const FEED = {
  list: (e) => [{ verb: 'lists', text: `${plural(e.listed, 'file')}, ${e.excluded} left out` }],
  stacks: (e) =>
    e.stacks.length === 0
      ? [{ verb: 'finds', text: 'no UI toolkit' }]
      : e.stacks.map((s) => ({ verb: 'finds', text: `${s.label} · ${plural(s.files, 'file')}` })),
  read: (e) => [{ verb: 'reads', text: `${tail(e.file)} · ${plural(e.values, 'value')}` }],
  census: (e) => [
    e.skipped
      ? { verb: 'skips', text: 'the census: no web pages' }
      : { verb: 'counts', text: `${plural(e.components, 'component')} and ${plural(e.rules, 'rule')}` },
  ],
  infer: (e) => [{ verb: 'infers', text: `${plural(e.tokens, 'token')}, ${e.near} near duplicates` }],
  grade: (e) => [{ verb: 'grades', text: `${e.letter ?? '-'} ${e.score ?? ''}: ${VERDICTS[e.verdict] ?? e.verdict}` }],
};

const OPEN = { running: 'running', failed: 'failed' };

export function specRunOf(run) {
  const last = new Map(run.events.map((e) => [e.at, e]));
  let from = run.startedAt;
  let open = true;
  const steps = PLAN.map(([id, name, what]) => {
    const e = last.get(id);
    if (e) {
      const step = { id, name, what, state: 'done', detail: DETAIL[id](e), startedAt: from, endedAt: e.t };
      from = e.t;
      return step;
    }
    const step = { id, name, what, state: 'next' };
    if (open) {
      open = false;
      step.state = OPEN[run.status] ?? 'next';
      step.startedAt = from;
      step.endedAt = run.endedAt ?? undefined;
      const reading = last.get('read');
      if (id === 'values' && reading) {
        step.detail = `${plural(reading.read, 'file')} read so far`;
      }
    }
    return step;
  });
  const feed = run.events.flatMap((e) => (FEED[e.at]?.(e) ?? []).map((row) => Object.assign(row, { t: e.t })));
  const values = last.get('values');
  const grade = last.get('grade');
  return {
    status: run.status,
    startedAt: run.startedAt,
    endedAt: run.endedAt ?? null,
    branch: run.branch ?? null,
    error: run.error ?? null,
    steps,
    feed: feed.slice(-FEED_MOST),
    stacks: last.get('stacks')?.stacks ?? [],
    checks: grade?.checks ?? [],
    files: values ? { read: values.read, scanned: values.scanned, values: values.values } : null,
    grade: grade ? { letter: grade.letter, score: grade.score, verdict: grade.verdict } : null,
  };
}

function readList(root) {
  try {
    const list = JSON.parse(readFileSync(path.join(root, RUNS_FILE), 'utf8'));
    return Array.isArray(list) ? list.filter((one) => one && typeof one.startedAt === 'string') : [];
  } catch {
    return [];
  }
}

function saveList(root, list) {
  const file = path.join(root, RUNS_FILE);
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, `${JSON.stringify(list.slice(0, KEEP), null, 2)}\n`);
    renameRetry(`${file}.tmp`, file);
  } catch {}
}

const summaryOf = (seen) => ({
  startedAt: seen.startedAt,
  endedAt: seen.endedAt,
  status: seen.status,
  branch: seen.branch,
  grade: seen.grade,
  files: seen.files,
});

export function specRuns(root, { clock = () => new Date() } = {}) {
  let current = null;
  const start = (branch = null) => {
    const run = { startedAt: clock().toISOString(), status: 'running', branch, events: [], endedAt: null };
    current = run;
    return {
      told(event) {
        if (event?.at && (event.at !== 'read' || run.events.length < EVENTS_MOST)) {
          run.events.push(event);
        }
      },
      end(error = null) {
        Object.assign(run, {
          status: error ? 'failed' : 'done',
          endedAt: clock().toISOString(),
          error: error ? error.message : null,
        });
        saveList(root, [summaryOf(specRunOf(run)), ...readList(root)]);
      },
    };
  };
  const status = () => {
    const shown = readList(root).filter((one) => one.startedAt !== current?.startedAt);
    return { run: current && specRunOf(current), earlier: shown.slice(0, EARLIER_MOST) };
  };
  return { start, status };
}
