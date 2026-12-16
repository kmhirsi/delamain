// The panel of a file, of a part, of a system outside the repo and of a kind of data in the Codebase view (SPEC 5.10).
// `panelOf` is pure: it reads the answer of `GET /codebase` and returns the rows; `drawPanel` draws them. Debt is
// shown as issues, never as a time to fix.
import { devOwner } from './codebase-layout.mjs';
import { contractOf, roleNames } from './codebase-outside.mjs';
import { h } from '../../shell/dom.mjs';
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
      ['Used by', shape.fanIn],
      ['Uses', shape.fanOut],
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
      ['Names offered', new Set(names.map((one) => one.name)).size],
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

const count = (value, word) => `${value} ${word}${value === 1 ? '' : 's'}`;
const baseOf = (file) => file.split('/').at(-1);
/** The files a row names: the first few. */
const SHOWN = 4;
const some = (files) =>
  files.length > SHOWN
    ? `${files.slice(0, SHOWN).map(baseOf).join(', ')} and ${files.length - SHOWN} more`
    : files.map(baseOf).join(', ');
/** The kinds of operation on a system outside, in the order of the panel. */
const OPERATIONS = [
  ['read', 'Reads'],
  ['change', 'Changes'],
  ['hard', 'Hard to undo'],
];
/** The files of a kind of data that the panel lists. */
const LISTED = 60;

/** How the package file of the repo lists a package. */
const LISTED_AS = { runtime: 'Ships with the product', dev: 'A tool of the repo' };

/** How tied the repo is to a system outside, as short flags: its door, what it can do and what it brings in. */
function tiesOf(system) {
  const direct = system.users.filter((user) => user.files.length > 0);
  const operations = system.operations ?? [];
  const around = direct.filter((user) => user.part !== system.door);
  let door = direct.length > 2 ? `No one door: ${direct.length} parts reach it directly` : null;
  if (system.door) {
    door =
      around.length > 0
        ? `${count(around.length, 'part')} reach it around its door, ${system.door}`
        : `One door: ${system.door}`;
  }
  // The contract says what is missing of it; a record with none says the same of the door and the operations.
  const contract = contractOf(system);
  const open = contract
    ? [contract.clear ? contract.word : null, ...contract.missing]
    : [
        operations.some((one) => one.kind === null) ? 'Runs operations the map doc does not name' : null,
        operations.length === 0 && system.commands.length > 0 ? 'Its operations are not in the map doc' : null,
      ];
  return [
    ...open,
    contract && !system.door ? null : door,
    operations.some((one) => one.kind === 'hard' && one.files.length > 0) ? 'Can do what is hard to undo' : null,
    system.brings ? 'Brings in what the repo does not write' : null,
  ].filter(Boolean);
}

/** A system outside the repo: how the code reaches it, who does, and each operation of its interface with its files. */
function outsidePanel(snapshot, system) {
  const partOf = new Map((snapshot.files ?? []).map((file) => [file.path, file.part]));
  const operations = system.operations ?? [];
  const row = (one) => ({
    code: one.name,
    text:
      one.files.length > 0
        ? `${[...new Set(one.files.map((file) => partOf.get(file)))].join(', ')} · ${some(one.files)}`
        : 'No code was found that runs it',
  });
  const how = [
    system.commands.length > 0 ? `Command ${system.commands.join(', ')}` : null,
    system.packages.length > 0 ? `Package ${system.packages.join(', ')}` : null,
    system.listed ? LISTED_AS[system.listed] : null,
  ].filter(Boolean);
  const group = (kind, title, tone) => ({ title, tone, rows: operations.filter((one) => one.kind === kind).map(row) });
  return {
    kind: 'outside',
    title: system.name,
    place: [system.kind === 'library' ? 'A library' : 'A service outside the repo', ...how].join(' · '),
    text: system.purpose ?? '',
    flags: tiesOf(system),
    numbers: rows([
      ['Role', roleNames(system) || NONE],
      ['Parts that reach it', system.users.length],
      ['Files that reach it', new Set(system.users.flatMap((user) => user.files)).size],
      ['Operations', operations.length > 0 ? operations.length : NONE],
    ]),
    sections: [
      { title: 'Why it is there', rows: system.why ? [{ text: `${system.why}.` }] : [] },
      {
        title: 'Reached by',
        rows: system.users.map((user) => ({
          name: user.part,
          text:
            user.files.length > 0 ? `${count(user.files.length, 'file')}: ${some(user.files)}` : 'Named by the map doc',
        })),
      },
      ...(system.brings ? [{ title: 'Brings in', tone: 'amber', rows: [{ text: system.brings }] }] : []),
      ...OPERATIONS.map(([kind, title]) => group(kind, title, kind === 'hard' ? 'red' : null)),
      group('import', 'Takes from the package', null),
      group(null, 'Not in the map doc', 'amber'),
    ].filter((one) => one.rows.length > 0),
  };
}

const linesIn = (list) => list.reduce((sum, file) => sum + (file.lines ?? 0), 0);

/** The files of a part that are only for the developers of the repo: its tests and what they share, by area. */
function devPanel(snapshot, title, owner) {
  const files = (snapshot.files ?? []).filter((file) => file.part === owner && file.dev);
  if (files.length === 0) {
    return null;
  }
  const areas = [...new Set(files.map((file) => file.area ?? owner))];
  const all = (snapshot.files ?? []).filter((file) => file.part === owner);
  return {
    kind: 'dev',
    title,
    place: 'Developers only · the product does not run it',
    text: `The tests of ${owner} and what they share. They are set apart from the part under the line of the map, and the package should not publish them.`,
    flags: [],
    numbers: rows([
      ['Files', files.length],
      ['Lines', linesIn(files).toLocaleString('en-US')],
      ['Share of the part', `${Math.round((100 * linesIn(files)) / Math.max(1, linesIn(all)))}% of its lines`],
    ]),
    sections: [
      {
        title: 'By area',
        rows: areas.map((area) => {
          const own = files.filter((file) => (file.area ?? owner) === area);
          return { name: area, text: `${count(own.length, 'file')}, ${linesIn(own).toLocaleString('en-US')} lines` };
        }),
      },
    ],
  };
}

/** A kind of data of the repo: its files, and the parts whose code names them. */
function dataPanel(kind) {
  const named = kind.files.filter((file) => file.readers.length > 0);
  const files = [...named, ...kind.files.filter((file) => file.readers.length === 0)];
  const more = files.length - LISTED;
  return {
    kind: 'data',
    title: kind.kind,
    place: 'Data · read, not run',
    text: 'A line goes to each part whose code names one of these files. A file that no code names can still be read by its folder, or by an agent.',
    flags: [],
    numbers: rows([
      ['Files', kind.files.length],
      ['Lines', kind.lines.toLocaleString('en-US')],
      ['Named in code', `${named.length} of ${kind.files.length}`],
    ]),
    sections: [
      {
        title: 'Named in the code of',
        empty: 'No code names a file of this kind.',
        rows: kind.readers.map((reader) => ({
          name: reader.part,
          text: `${count(reader.reads.length, 'file')}, from ${some(reader.files)}`,
        })),
      },
      {
        title: 'Files',
        rows: [
          ...files.slice(0, LISTED).map((file) => ({
            code: file.path,
            text: file.readers.length > 0 ? `Named in ${some(file.readers)}` : 'No code names it',
          })),
          ...(more > 0 ? [{ text: `and ${count(more, 'file')} more` }] : []),
        ],
      },
    ],
  };
}

/**
 * The rows of the panel of `target`: `{ file: path }` (or the path itself), `{ part: name }`, `{ outside: name }` or
 * `{ data: kind }`; null when the snapshot has none of that name.
 * @param {object} snapshot the answer of `GET /codebase`
 * @param {string | { file?: string | null, part?: string | null, outside?: string | null, data?: string | null } |
 *   null} target
 */
export function panelOf(snapshot, target) {
  const wanted = typeof target === 'string' ? { file: target } : (target ?? {});
  if (wanted.outside) {
    const system = (snapshot.outside ?? []).find((one) => one.name === wanted.outside);
    return system ? outsidePanel(snapshot, system) : null;
  }
  if (wanted.data) {
    const kind = (snapshot.data ?? []).find((one) => one.kind === wanted.data);
    return kind ? dataPanel(kind) : null;
  }
  if (wanted.file) {
    const file = (snapshot.files ?? []).find((one) => one.path === wanted.file);
    return file ? filePanel(snapshot, file) : null;
  }
  const part = (snapshot.parts ?? []).find((one) => one.name === wanted.part);
  if (!part && devOwner(wanted.part)) {
    return devPanel(snapshot, wanted.part, devOwner(wanted.part));
  }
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

const numbersList = (panel) =>
  h('dl', {}, ...panel.numbers.map(({ label, value }) => h('div', {}, h('dt', {}, label), h('dd', {}, `${value}`))));

/** A row of a section: a part or a code name, then what is said of it. */
const sectionRow = ({ name, code, text }) =>
  h(
    'li',
    {},
    name ? h('strong', {}, name) : null,
    code ? h('code', {}, code) : null,
    name || code ? ' ' : null,
    h('span', {}, text),
  );

/** The panel of a system outside or of a kind of data: what it is, its flags, its numbers and its sections. */
function drawSections(panel, shut) {
  return h(
    'aside',
    { class: 'cb-panel', 'aria-label': `Panel of ${panel.title}` },
    h('header', {}, h('div', {}, h('h2', {}, panel.title), h('p', {}, panel.place)), shut),
    h('p', {}, panel.text),
    panel.flags.length > 0 ? h('ul', { class: 'cb-ties' }, ...panel.flags.map((flag) => h('li', {}, flag))) : null,
    numbersList(panel),
    ...panel.sections.map((one) =>
      h(
        'section',
        { 'data-tone': one.tone ?? null },
        h('h3', {}, one.title),
        one.rows.length > 0
          ? h('ul', { class: 'cb-rows' }, ...one.rows.map(sectionRow))
          : h('p', {}, one.empty ?? 'Nothing.'),
      ),
    ),
  );
}

/** The panel as an element; `close` closes it. `review` is the agent review of a part or an area. */
export function drawPanel(panel, close, review = null) {
  const shut = h('button', { type: 'button', class: 'ghost cb-shut', 'aria-label': 'Close the panel' }, '×');
  shut.addEventListener('click', close);
  if (panel.sections) {
    return drawSections(panel, shut);
  }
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
    h('p', {}, h('a', { class: 'button cb-fix', href: panel.plan }, 'Plan a fix')),
    review,
    numbersList(panel),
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
