// The Code quality tab of the Health view (SPEC 5.8): the grades of the last main HEAD, the trend of the history and
// the worst files. `model.quality` holds the records of `quality.jsonl`, the oldest first. Its grade stays apart from
// the readiness score.
import { h } from './dom.mjs';
import { card, listenTips, marked, percent, plural, table } from './viz.mjs';

const WORST = 10;
const SKILL = 'improve-codebase-architecture';
/** The longest idea that a plan session takes. */
const IDEA_MAX = 8000;

const worstFirst = (a, b) =>
  (b.hotspot ?? 0) - (a.hotspot ?? 0) || (b.minutes ?? 0) - (a.minutes ?? 0) || a.file.localeCompare(b.file);

/** The files with the highest hotspot score, the worst first. */
export function worstFiles(files = []) {
  return files.toSorted(worstFirst).slice(0, WORST);
}

function duration(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) {
    return `${rest} min`;
  }
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

const issueText = ({ check, line, value, threshold }) => `${check}, line ${line}: ${value} (threshold ${threshold})`;

/** The route of the Plan view with the seed of a fix: the file, its issues and the skill. It writes nothing. */
function planHash({ file, issues = [] }) {
  const seed = { file, issues: issues.map((issue) => issueText(issue)).join('\n'), skill: SKILL };
  return `#plan?${new URLSearchParams(seed)}`;
}

/** The idea of a plan session from the seed in the query of the route; null with no seed. */
export function seedIdea({ file, issues, skill } = {}) {
  if (!file) {
    return null;
  }
  const list = String(issues ?? '')
    .split('\n')
    .filter(Boolean)
    .map((issue) => `- ${issue}`);
  const text = [`Use the ${skill ?? SKILL} skill to plan a fix for ${file}.`, 'Issues:', ...list].join('\n');
  return text.slice(0, IDEA_MAX);
}

function badge(grade, name) {
  const label = grade ? `${name} grade ${grade}` : `No ${name.toLowerCase()} grade`;
  return h('span', { class: 'grade', 'data-grade': grade ?? 'none', role: 'img', 'aria-label': label }, grade ?? '–');
}

const gradePart = (grade, name) => h('div', { class: 'grade-part' }, badge(grade, name), h('span', {}, name));

function summary({ grade, coverageGrade, note, sha }) {
  return h(
    'section',
    { class: 'health-hero quality-hero' },
    gradePart(grade, 'Maintainability'),
    gradePart(coverageGrade, 'Coverage'),
    h(
      'div',
      { class: 'quality-words' },
      h('p', {}, `main at ${String(sha).slice(0, 8)}. These grades are not part of the readiness score.`),
      note ? h('p', { class: 'quality-note' }, note) : null,
    ),
  );
}

const debt = (ratio) => (typeof ratio === 'number' ? `${(100 * ratio).toFixed(1)}%` : 'unknown');
const dayOf = (at) => String(at).slice(0, 10);

function point(record, max) {
  const { sha, at, grade, ratio } = record;
  const tip = `${dayOf(at)} ${String(sha).slice(0, 8)}: grade ${grade ?? 'none'}, debt ratio ${debt(ratio)}`;
  const bar = typeof ratio === 'number' ? h('i', { style: `height:${(100 * ratio) / max}%` }) : null;
  const label = h('span', { 'aria-hidden': 'true' }, grade ?? '–');
  return h('li', { 'data-point': sha }, marked('div', { class: 'stack', tip }, bar), label);
}

function chart(records) {
  const max = Math.max(...records.map((r) => r.ratio ?? 0)) || 1;
  const points = h('ol', {}, ...records.map((record) => point(record, max)));
  const note = 'One column per main HEAD, the oldest first. Height: debt ratio; lower is better.';
  return [h('div', { class: 'columns' }, points), h('p', { class: 'viz-note' }, note)];
}

function trendTable(records) {
  const rows = records.map((r) => [
    dayOf(r.at),
    String(r.sha).slice(0, 8),
    r.grade ?? '–',
    debt(r.ratio),
    r.coverageGrade ?? '–',
  ]);
  return [table(['Day', 'HEAD', 'Grade', 'Debt ratio', 'Coverage grade'], rows)];
}

function trend(records, { tables, onTables }) {
  const toggle = h('button', { type: 'button', 'data-item': 'trend-view' }, tables ? 'Show chart' : 'Show table');
  toggle.addEventListener('click', () => onTables(!tables));
  const title = `Trend over ${plural(records.length, 'HEAD')}`;
  return card({ id: 'trend', title, extra: toggle }, tables ? trendTable(records) : chart(records));
}

function fileRow(entry, go) {
  const { file, grade, minutes, coverage, coverageGrade, issues = [] } = entry;
  const covered = typeof coverage === 'number' ? `coverage ${percent(coverage)} (${coverageGrade})` : 'no coverage';
  const button = h('button', { type: 'button', 'data-item': `fix:${file}` }, 'Plan a fix');
  button.addEventListener('click', () => go(planHash(entry)));
  const list = issues.map((issue) => h('li', {}, issueText(issue)));
  return h(
    'li',
    { class: 'quality-file', 'data-file': file },
    badge(grade, 'Maintainability'),
    h(
      'div',
      {},
      h('h3', {}, file),
      h('p', {}, `${duration(minutes ?? 0)} to fix · ${covered}`),
      list.length > 0 ? h('ul', { class: 'quality-issues' }, ...list) : h('p', {}, 'No issue.'),
    ),
    button,
  );
}

function worst(files, go) {
  const rows = worstFiles(files).map((entry) => fileRow(entry, go));
  return h(
    'section',
    { class: 'health-group' },
    h('header', {}, h('h2', {}, 'Worst files'), h('span', {}, 'by hotspot score')),
    rows.length > 0 ? h('ul', {}, ...rows) : h('p', { class: 'health-wait' }, 'No graded file.'),
  );
}

/**
 * The parts of the tab. `tables` shows the trend as its table; `go` moves to a route.
 * @param {object[] | undefined} records
 * @param {{ tables: boolean, onTables: (tables: boolean) => void, go: (hash: string) => void }} options
 */
export function qualityParts(records = [], { go, ...view }) {
  const last = records.at(-1);
  if (!last) {
    const none = 'No code quality record yet. One is made for each new HEAD of main.';
    return [h('p', { class: 'health-wait' }, none)];
  }
  const tip = h('div', { class: 'viz-tip', role: 'tooltip', hidden: true });
  const body = h('div', { class: 'quality' }, summary(last), trend(records, view), worst(last.files, go), tip);
  listenTips(body, tip);
  return [body];
}
