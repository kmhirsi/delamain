// The panel of a file and of a part in the Codebase view (SPEC 5.10). `panelOf` is pure: it reads the answer of
// `GET /codebase` and returns the rows; `drawPanel` draws them. Debt is shown as issues, never as a time to fix.
import { h } from './dom.mjs';
import { seedIdea } from './health-quality.mjs';

const SKILL = 'improve-codebase-architecture';
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/iu;
const ALL_NAMES = 'all names';
const NONE = '–';

const unique = (items) => [...new Set(items)];
const total = (values) => values.reduce((sum, value) => sum + value, 0);
const issueText = ({ check, line, value, threshold }) => `${check}, line ${line}: ${value} (threshold ${threshold})`;

function debtWord(grade) {
  if (!grade) {
    return null;
  }
  if (grade === 'A' || grade === 'B') {
    return 'Healthy';
  }
  return grade === 'C' ? 'Some debt' : 'Needs work';
}

function testWord(coverage) {
  if (typeof coverage !== 'number') {
    return null;
  }
  if (coverage === 0) {
    return 'No tests';
  }
  return coverage >= 0.7 ? 'Well tested' : 'Thinly tested';
}

/** The uses of files of `part` by other parts. */
const usesOfPart = (snapshot, part) => (snapshot.uses ?? []).filter((use) => use.part === part && use.user !== part);

/**
 * Each name offered with the parts that rely on it: the `offered` names of the interface, then the names that `uses`
 * take; `around` marks a name that a use takes around the interface.
 */
function offersOf(offered, uses) {
  const rows = new Map();
  // Two interface files can offer the same name (`default`): its one row holds the parts of both.
  for (const { name, reliedOnBy = [] } of offered) {
    rows.set(name, { name, parts: unique([...(rows.get(name)?.parts ?? []), ...reliedOnBy]), around: false });
  }
  const through = new Set(offered.map((one) => `${one.file}\n${one.name}`));
  for (const use of uses) {
    for (const name of use.names ?? []) {
      if (!use.around && through.has(`${use.file}\n${name}`)) {
        continue;
      }
      const row = rows.get(name) ?? { name, parts: [], around: false };
      row.parts = unique([...row.parts, use.user]);
      row.around ||= Boolean(use.around);
      rows.set(name, row);
    }
  }
  return [...rows.values()];
}

/** The findings of both lenses that `holds` takes, as sentences. */
function findingsOf(snapshot, holds) {
  const structure = snapshot.lenses?.structure ?? snapshot.findings ?? [];
  const quality = snapshot.lenses?.quality ?? [];
  return unique([...structure, ...quality].filter(holds).map((one) => one.text));
}

/** The seed of Plan a fix: the idea, and the route of the Plan view that fills it in. It writes nothing. */
function planOf(place, findings, issues) {
  const lines = [...findings, ...issues];
  const seed = {
    file: place,
    issues: (lines.length > 0 ? lines : ['No finding is recorded for this place.']).join('\n'),
    skill: SKILL,
  };
  return { idea: seedIdea(seed), plan: `#plan?${new URLSearchParams(seed)}` };
}

/** Fan-in, fan-out, interface, depth and unused exports of a file; unknown for a file whose uses are not read. */
function shapeOf(snapshot, file) {
  const links = (snapshot.links ?? []).filter((one) => !TEST_FILE.test(one.file));
  const exported = (snapshot.exports ?? []).find((one) => one.file === file.path);
  if (!exported) {
    return { fanIn: NONE, fanOut: NONE, face: NONE, depth: NONE, unused: NONE };
  }
  const taking = links.filter((one) => one.target === file.path);
  const taken = new Set(taking.flatMap((one) => one.names ?? []));
  const face = (exported.own ?? exported.names.length) + (exported.params ?? 0);
  return {
    fanIn: unique(taking.map((one) => one.file)).length,
    fanOut: unique((snapshot.links ?? []).filter((one) => one.file === file.path).map((one) => one.target)).length,
    face,
    depth: face > 0 ? `${Math.round(file.lines / face)} lines each` : NONE,
    unused: taken.has(ALL_NAMES) ? 0 : exported.names.filter((name) => !taken.has(name)).length,
  };
}

const rows = (pairs) => pairs.map(([label, value]) => ({ label, value }));

function filePanel(snapshot, file) {
  const state = snapshot.fileStates?.[file.path] ?? {};
  const face = (snapshot.interfaces ?? []).find((one) => one.part === file.part);
  const uses = usesOfPart(snapshot, file.part).filter((use) => use.file === file.path);
  const offers = offersOf(
    (face?.names ?? []).filter((one) => one.file === file.path),
    uses,
  );
  const issues = (state.issues ?? []).map(issueText);
  const place = file.area ? `${file.part} › ${file.area}` : file.part;
  const findings = findingsOf(snapshot, (one) => (one.files ?? one.places ?? []).includes(file.path));
  const shape = shapeOf(snapshot, file);
  const flags = [
    debtWord(state.grade),
    testWord(state.coverage),
    face?.files?.includes(file.path) ? 'Interface file' : null,
    uses.some((use) => use.around) ? 'Used around the interface' : null,
  ].filter(Boolean);
  return {
    kind: 'file',
    title: file.path,
    place,
    grade: state.grade ?? null,
    flags,
    numbers: rows([
      ['Lines', file.lines],
      ['Issues', state.issues ? issues.length : NONE],
      ['Coverage', typeof state.coverage === 'number' ? `${Math.round(state.coverage * 100)}%` : NONE],
      ['Commits, 90 d', state.churn ?? NONE],
      ['Fan-in', shape.fanIn],
      ['Fan-out', shape.fanOut],
      ['Interface', shape.face],
      ['Depth', shape.depth],
      ['Unused exports', shape.unused],
    ]),
    offers,
    issues,
    findings,
    ...planOf(`${place} (${file.path})`, findings, issues),
  };
}

function partPanel(snapshot, part) {
  const face = (snapshot.interfaces ?? []).find((one) => one.part === part.name);
  const names = face?.names ?? [];
  const uses = usesOfPart(snapshot, part.name);
  const files = (snapshot.files ?? []).filter((one) => one.part === part.name);
  const states = snapshot.fileStates ?? {};
  const issues = files.flatMap((file) =>
    (states[file.path]?.issues ?? []).map((issue) => `${file.path}: ${issueText(issue)}`),
  );
  const churns = (face?.files ?? []).map((file) => states[file]?.churn).filter((one) => typeof one === 'number');
  const paths = new Set(files.map((file) => file.path));
  const findings = findingsOf(
    snapshot,
    (one) => (one.parts ?? []).includes(part.name) || (one.places ?? one.files ?? []).some((path) => paths.has(path)),
  );
  const count = (list) => total(list.map((use) => use.uses ?? 0));
  return {
    kind: 'part',
    title: part.name,
    place: part.name,
    grade: null,
    flags: [part.state].filter(Boolean),
    numbers: rows([
      ['Names offered', names.length],
      ['Names used', names.filter((one) => (one.reliedOnBy ?? []).length > 0).length],
      ['Parts that rely on it', (face?.reliedOnBy ?? []).length],
      ['Uses through the interface', count(uses.filter((use) => !use.around && !use.noInterface))],
      ['Uses around the interface', count(uses.filter((use) => use.around))],
      ['Commits of the interface, 90 d', churns.length > 0 ? total(churns) : NONE],
    ]),
    offers: offersOf(names, uses),
    issues,
    findings,
    ...planOf(part.name, findings, issues),
  };
}

/**
 * The rows of the panel of `target`: `{ file: path }` (or the path itself) or `{ part: name }`; null when the
 * snapshot has no such file or part.
 * @param {object} snapshot the answer of `GET /codebase`
 * @param {string | { file?: string | null, part?: string | null } | null} target
 */
export function panelOf(snapshot, target) {
  const wanted = typeof target === 'string' ? { file: target } : (target ?? {});
  if (wanted.file) {
    const file = (snapshot.files ?? []).find((one) => one.path === wanted.file);
    return file ? filePanel(snapshot, file) : null;
  }
  const part = (snapshot.parts ?? []).find((one) => one.name === wanted.part);
  return part ? partPanel(snapshot, part) : null;
}

const section = (title, ...content) => h('section', {}, h('h3', {}, title), ...content);

const offerRow = ({ name, parts, around }) =>
  h(
    'li',
    {},
    h('code', {}, name),
    ' ',
    h('span', {}, parts.length > 0 ? parts.join(', ') : 'No part uses it'),
    ' ',
    around ? h('span', { class: 'cb-around' }, 'around') : null,
  );

/** The panel as an element; `close` closes it. `review` is the agent review of a part or an area. */
export function drawPanel(panel, close, review = null) {
  const shut = h('button', { type: 'button', class: 'cb-shut', 'aria-label': 'Close the panel' }, '×');
  shut.addEventListener('click', close);
  return h(
    'aside',
    { class: 'cb-panel', 'aria-label': `Panel of ${panel.title}` },
    h(
      'header',
      {},
      panel.kind === 'file'
        ? h(
            'span',
            {
              class: 'grade',
              'data-grade': panel.grade ?? 'none',
              role: 'img',
              'aria-label': panel.grade ? `Grade ${panel.grade}` : 'No grade',
            },
            panel.grade ?? NONE,
          )
        : null,
      h('div', {}, h('h2', {}, panel.title), h('p', {}, panel.kind === 'file' ? `File · ${panel.place}` : 'Part')),
      shut,
    ),
    h('p', { class: 'cb-flags' }, ...panel.flags.map((flag) => h('span', {}, flag))),
    h('p', {}, h('a', { class: 'cb-fix', href: panel.plan }, 'Plan a fix')),
    review,
    h('dl', {}, ...panel.numbers.map(({ label, value }) => h('div', {}, h('dt', {}, label), h('dd', {}, `${value}`)))),
    section(
      'Offers to other parts',
      panel.offers.length > 0 ? h('ul', {}, ...panel.offers.map(offerRow)) : h('p', {}, 'Nothing.'),
    ),
    section(
      'Issues',
      panel.issues.length > 0
        ? h('ul', {}, ...panel.issues.map((issue) => h('li', {}, issue)))
        : h('p', {}, 'No issue.'),
    ),
  );
}
