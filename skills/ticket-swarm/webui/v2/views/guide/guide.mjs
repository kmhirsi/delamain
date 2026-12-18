import { h, s } from '../../shell/dom.mjs';
import { parseHash } from '../../shell/router.mjs';
import { revealSection, sectionRail } from '../ui/ui-parts.mjs';

export const RAIL = [
  [
    'Start',
    [
      ['start', 'Getting started'],
      ['views', 'The views'],
    ],
  ],
  [
    'How it sees a repo',
    [
      ['sight', 'Three ways of seeing'],
      ['architecture', 'Architecture'],
      ['ux', 'UX and the Journeys'],
      ['ui', 'UI and the design spec'],
      ['limits', 'Limits at a glance'],
      ['measured', 'Measured'],
      ['files', 'Files it reads and writes'],
    ],
  ],
  [
    'Reference',
    [
      ['words', 'Words'],
      ['commands', 'Commands'],
    ],
  ],
];

const GLYPHS = {
  codebase: ['M2 2.5h12v11H2zM7 2.5v11M7 7.5h7'],
  design: ['M2 3.5h12v9H2zM2 6h12M5 8.5h6M5 10.5h4'],
  ui: ['M2.5 2.5H7V7H2.5zM9 2.5h4.5V7H9zM2.5 9H7v4.5H2.5zM13.5 11.25a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0z'],
  map: [
    'M5.25 4a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0zM14.25 4a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0zM9.75 12a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0z',
    'M5.25 4h5.5M4.4 5.5l2.7 5M11.6 5.5l-2.7 5',
  ],
  agents: [
    'M8 1.6l2.6 1.5v3L8 7.6 5.4 6.1v-3zM4.9 7.1l2.6 1.5v3l-2.6 1.5-2.6-1.5v-3zM11.1 7.1l2.6 1.5v3l-2.6 1.5-2.6-1.5v-3z',
  ],
  health: ['M1.5 8h3l1.5-4 3 8 1.5-4h4'],
  insights: ['M3.5 12.5V9M7 12.5V4M10.5 12.5V7M14 12.5V5.5M1.5 14.5h13'],
  code: ['M5.5 4 1.5 8l4 4M10.5 4l4 4-4 4'],
  browser: ['M1.5 2.5h13v11h-13zM1.5 5.5h13'],
  person: ['M10.75 5a2.75 2.75 0 1 1-5.5 0 2.75 2.75 0 0 1 5.5 0zM2.5 14c.5-3 2.7-4.5 5.5-4.5s5 1.5 5.5 4.5'],
};

const glyph = (name) =>
  s(
    'svg',
    { class: 'gd-ico', viewBox: '0 0 16 16', 'aria-hidden': 'true' },
    ...GLYPHS[name].map((d) => s('path', { d })),
  );

const tier3 = () => h('span', { class: 'tier' }, h('span', { class: 'mp tier-3' }, 'Tier 3'));
const dot = (label) => h('span', { class: 'gd-dot', role: label ? 'img' : null, 'aria-label': label ?? null });
const sub = (text) => h('span', { class: 'gd-sub' }, text);
const code = (text) => h('code', {}, text);
const ref = (text) => h('span', { class: 'ref' }, text);
const chip = (text, tone) => h('span', { class: 'chip', 'data-tone': tone ?? null }, text);
const lead = (...kids) => h('p', { class: 'gd-lead' }, ...kids);
const who = (mark, text) => h('b', { class: 'gd-who' }, mark, text);

function flow(label, steps) {
  const items = steps.flatMap(([caps, title, extra], at) => [
    at ? h('li', { class: 'gd-wire', 'aria-hidden': 'true' }) : null,
    h(
      'li',
      { class: at === steps.length - 1 ? 'gd-node gd-end' : 'gd-node' },
      h('span', { class: 'caps' }, caps),
      h('b', {}, title),
      extra,
    ),
  ]);
  return h('ol', { class: 'gd-flow', 'aria-label': label }, ...items);
}

const tagged = (title, tag, ...body) =>
  h('article', { class: 'card' }, h('header', {}, h('h3', {}, title), tag), h('div', { class: 'gd-in' }, ...body));

const card = (title, ...body) => tagged(title, null, ...body);

const list = (kind, items) =>
  h('ul', { class: `gd-list gd-${kind}` }, ...items.map((item) => h('li', {}, ...[item].flat())));

const banner = (tone, title, text, ...rest) =>
  h('div', { class: 'banner', 'data-tone': tone }, h('div', {}, h('b', {}, title), ...rest, h('p', {}, text)));

const seg = (label, names) =>
  h(
    'div',
    { class: 'seg', 'data-size': 'small', role: 'group', 'aria-label': label },
    ...names.map((name, at) => h('button', { type: 'button', 'aria-pressed': at === 0 ? 'true' : 'false' }, name)),
  );

const section = (id, title, ...body) =>
  h('section', { class: 'ui-section', id: `guide-${id}` }, h('h2', {}, title), ...body);

const steps = () => [
  ['1 · Set up', 'Install the skills and the board', code('npx delamain setup')],
  ['2 · Health', 'Make the repo ready for agents', sub('Every blocking check green')],
  ['3 · Plan', 'Turn an idea into tickets', sub('New feature, in the title bar')],
  [
    '4 · Execution',
    'The swarm builds each ticket',
    h('span', { class: 'gd-sub' }, 'You answer the Inbox ', dot('a question waits for you')),
  ],
  ['5 · Land', 'Review and merge', ref('main')],
];

function startSection() {
  return section(
    'start',
    'Getting started',
    lead(
      'Five steps from a repo to work that lands in ',
      ref('main'),
      '. Each step is a view or a command; work flows left to right, as on the Map.',
    ),
    flow('From a repo to main', steps()),
    banner(
      'blue',
      'Before step 3',
      'Open Architecture, UX and UI once. They tell the agents, and you, what the repo is before anyone changes it.',
    ),
  );
}

export const VIEW_GROUPS = [
  [
    'What the repo is',
    'Observe',
    [
      ['codebase', 'Architecture', 'The parts of the code, what each offers and who relies on it'],
      ['design', 'UX', 'Every place of the app and the ways between them, as walked by the stories'],
      ['ui', 'UI', 'The rules of the interface: colour, type, space, components, words'],
    ],
  ],
  [
    'What is being built',
    'Build',
    [
      ['map', 'Execution', 'Every feature, its tickets and the agents on them, live'],
      ['agents', 'Agents', 'Who can work: models, tiers, limits, the pipeline'],
    ],
  ],
  [
    'How it is going',
    'Check',
    [
      ['health', 'Health', 'Is the repo ready for agents, and its own docs'],
      ['insights', 'Insights', 'Cost, results and lessons of the runs'],
    ],
  ],
];

function viewsSection() {
  return section(
    'views',
    'The views',
    lead('The activity bar groups the views by the question they answer.'),
    h(
      'div',
      { class: 'gd-groups' },
      ...VIEW_GROUPS.map(([title, kind, views]) =>
        h(
          'article',
          { class: 'card gd-group' },
          h('header', {}, h('h3', {}, title), chip(kind)),
          h(
            'div',
            { class: 'gd-in' },
            h(
              'ul',
              { class: 'gd-views' },
              ...views.map(([view, name, text]) =>
                h('li', {}, glyph(view), h('a', { href: `#${view}` }, name), h('span', {}, text)),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

const node = (...kids) => h('div', { class: 'gd-node' }, ...kids);
const wire = () => h('i', { class: 'gd-wire', 'aria-hidden': 'true' });
const row = (reads, made, saved, shown) => [reads, wire(), made, wire(), saved, wire(), shown];
const end = (view, name) => h('div', { class: 'gd-node gd-end' }, who(glyph(view), h('a', { href: `#${view}` }, name)));

function sightSection() {
  const head = ['Reads', 'Made by', 'Saved to', 'Shows in'].flatMap((name, at) => [
    at ? h('span', {}) : null,
    h('span', { class: 'caps' }, name),
  ]);
  return section(
    'sight',
    'Three ways of seeing',
    lead(
      'Each observability view reads one thing, is made by one kind of worker, and saves what it found in the repo, so the next reading starts from it.',
    ),
    h(
      'div',
      { class: 'gd-pipes' },
      ...head,
      ...row(
        node(h('b', {}, 'The code at a commit'), sub('imports, exports, sizes, git history')),
        node(
          who(glyph('code'), 'Code'),
          sub('boxes, wires, findings'),
          who(tier3(), 'An agent'),
          sub('names the parts, once'),
          who(dot(), 'You approve'),
        ),
        node(code('docs/MAP.md')),
        end('codebase', 'Architecture'),
      ),
      ...row(
        node(h('b', {}, 'The running app'), sub('in a browser, on a demo repo')),
        node(
          who(glyph('browser'), 'A browser'),
          sub('walks each story in 4 variants'),
          who(glyph('agents'), 'An agent drafts the stories, you approve them'),
        ),
        node(code('.claude/journeys/'), sub('frames, coverage map')),
        end('design', 'UX'),
      ),
      ...row(
        node(h('b', {}, 'The style code'), sub('stylesheets, tokens, components')),
        node(who(glyph('code'), 'Code'), sub('reads, grades, suggests next steps'), sub('No agent, no browser')),
        node(code('docs/design/'), sub('spec and report')),
        end('ui', 'UI'),
      ),
    ),
  );
}

function architectureSection() {
  return section(
    'architecture',
    'Architecture',
    lead(
      'One canvas of the whole codebase. Code draws everything you see; an agent only decides where one part ends and the next begins.',
    ),
    h(
      'div',
      { class: 'gd-two' },
      card(
        'How it is made',
        h(
          'ol',
          { class: 'gd-steps' },
          h(
            'li',
            {},
            h('b', {}, 'First map.'),
            ' With no ',
            code('docs/MAP.md'),
            ' the canvas shows the top folders and ',
            h('b', {}, 'Write the map'),
            '. One agent run on ',
            tier3(),
            ' reads the surfaces inward and drafts the parts. Or ',
            h('b', {}, 'Write the map in shards'),
            ': many Tier 1 runs each map 40 to 80 files, one Tier 2 run names the parts, and Tier 1 Update runs place what they missed, at about half the cost.',
          ),
          h(
            'li',
            {},
            h('b', {}, 'You approve.'),
            ' The draft of ',
            code('docs/MAP.md'),
            ' shows on the map itself, with a tag on each new or changed part and its cost shown first. Nothing is written until you accept it.',
          ),
          h(
            'li',
            {},
            h('b', {}, 'Every commit after.'),
            ' Code lays out the parts, sizes, wires and findings again, with no agent. Files that fall off the map get ',
            h('b', {}, 'Update the map'),
            ', on the cheapest model.',
          ),
          h(
            'li',
            {},
            h('b', {}, 'The stories.'),
            ' With no ',
            code('docs/STORIES.md'),
            ', ',
            h('b', {}, 'Write the stories'),
            ' drafts them from the code, the map and the places of the app. A surface no story starts on, or a step that reaches nothing, gets ',
            h('b', {}, 'Update the stories'),
            '. Tell the agent what to change in your own words, as often as you like, then accept.',
          ),
        ),
        seg('Lenses', ['Structure', 'Stories', 'Code quality']),
        sub('Three lenses on one layout: a lens lights and lists, it never moves a part.'),
      ),
      card(
        'What it shows, and what it cannot',
        h('h4', { class: 'gd-h4' }, 'From code alone'),
        list('yes', [
          'Size, interface and who relies on each part',
          'Uses around an interface, forbidden uses, cycles',
          'Files that change together but never import each other',
          'Missing tests and line coverage, when you measure it',
          'Wires from JS, TS and Python imports, path aliases and workspace packages included; files in other languages get no wires',
        ]),
        h('h4', { class: 'gd-h4' }, 'Only a review can judge'),
        list('no', [
          'Whether an interface is the right one and hides enough',
          'Whether a seam is real, or one idea is split too thin',
          'A contract that talks by routes or files that no line of the map names',
        ]),
      ),
    ),
  );
}

function uxSection() {
  return section(
    'ux',
    'UX and the Journeys',
    lead(
      'The UX view is a map of every place of the app, drawn from frames a browser took while walking written stories. It shows what a person sees, not what the code says.',
    ),
    flow('How the journeys are made', [
      ['Stories', 'One file per way through the app', code('journeys/stories/')],
      ['Demo repo', 'A fresh repo and a stand-in agent', sub('No model is called, nothing real changes')],
      [
        'Browser',
        'Walks each step, 4 variants',
        h(
          'span',
          { class: 'gd-variants' },
          ...['PC · dark', 'PC · light', 'Phone · dark', 'Phone · light'].map((name) => chip(name)),
        ),
      ],
      ['Capture', 'Frames, coverage, interactions', code('.claude/journeys/')],
      ['UX view', 'Places and the ways between them', sub('Load times from the benchmark')],
    ]),
    flow('How another repo is walked', [
      ['Find the app', 'Vite, Next.js, Astro, Flask, FastAPI or static pages', code('package.json')],
      ['Start it', 'Its own dev server, on a free port', sub('Stopped when the walk ends')],
      [
        'Walk',
        'Every route, then every control, breadth first',
        sub('Saves and sends held back, outside sites blocked'),
      ],
      ['Capture', 'The walk again in the 3 other variants', code('<repo>/.claude/journeys/')],
      ['UX view', 'Places, ways, and what the walk found', sub('A banner for skipped controls, errors, a login')],
    ]),
    h(
      'div',
      { class: 'gd-two' },
      card(
        'When it is out of date',
        h(
          'p',
          {},
          'The capture is stamped with the commit it walked. After a feature lands the frames are older than the code, and the view says so in a banner until you capture again.',
        ),
        h(
          'div',
          { class: 'banner' },
          h(
            'div',
            {},
            h('b', {}, 'The map may be out of date.'),
            ' 14 commits landed since the last capture.',
            h('p', {}, 'Capture the screens to update every story.'),
          ),
          h(
            'button',
            { type: 'button', class: 'primary', tabindex: '-1', 'aria-hidden': 'true' },
            'Capture the screens',
          ),
        ),
      ),
      card(
        'What it cannot see',
        list('no', [
          'A place no story walks. Coverage counts the places reached against the places the app has.',
          'Real data: here every frame is of the demo repo, and elsewhere saves and sends are held back.',
          'Behind a login, in another repo: the walk does not sign in.',
          'Anything that happened after the last capture.',
        ]),
      ),
    ),
  );
}

function uiSection() {
  return section(
    'ui',
    'UI and the design spec',
    lead(
      'The UI view states the rules of the interface. For Delamain it reads them from its own stylesheet. For any other repo, code reads the style code of the branch and grades how well it keeps one set of rules.',
    ),
    flow('How the design spec is made', [
      ['Find', 'Every style file and component', sub('CSS, Tailwind, CSS-in-JS, themes')],
      ['Infer', 'The tokens it meant to have', sub('colour, type, space, radius, shadow')],
      ['Count', 'What breaks them', sub('raw values, duplicates, contrast pairs')],
      [
        'Grade',
        'A verdict and next steps',
        h('span', { class: 'gd-grades' }, chip('A', 'green'), chip('C 68'), chip('F 49', 'red')),
      ],
      ['Save', 'Write the spec', code('docs/design/')],
    ]),
    h(
      'div',
      { class: 'gd-two' },
      card(
        'Same sections for every repo',
        h(
          'p',
          {},
          "A repo with clean rules reads like Delamain's own UI view. A repo with none gets the same sections, each with what was found and the gap, so the two can be compared side by side.",
        ),
        seg('Sections', ['Colour', 'Type', 'Space', 'Shape', 'Components', 'Words']),
      ),
      card(
        'What it cannot see',
        list('no', [
          'Pages no walk reached: contrast as drawn comes from the last walk of the app, in its four looks.',
          'Words written inside components, so the words section is partial.',
          'Token names are guessed from how values are kept, so a few findings are false alarms.',
          'Native and Qt interfaces come out as unstyled.',
        ]),
      ),
    ),
  );
}

const mark = (text, no) => h('span', { class: 'gd-mark', 'data-no': no ? '' : null }, text);

const limits = () => [
  ['Reads', ['Code and git history'], ['The running app'], ['Style code']],
  ['Any repo', [mark('Yes')], [mark('Yes, with a web app')], [mark('Yes')]],
  ['Runs the app', [mark('No', true)], [mark('Yes'), ' on a demo repo here, as it is elsewhere'], [mark('No', true)]],
  [
    'Uses an agent',
    [tier3, ' once, for the first map'],
    [mark('No', true), ' a stand-in plays the agents'],
    [mark('No', true)],
  ],
  [
    'Needs you',
    [dot, 'Approve the map and the stories'],
    [dot, 'Approve the stories here; nothing elsewhere'],
    ['Nothing'],
  ],
  ['Kept fresh by', ['Every commit, by code'], ['A re-capture after a feature lands'], ['Read again per commit']],
  [
    'Blind to',
    ['Design judgement: is an interface the right one'],
    ['Any place no walk reaches; behind a login; real data'],
    ['Pixels where no walk reached, text inside components'],
  ],
];

const cell = (parts) => h('td', {}, ...parts.map((part) => (typeof part === 'function' ? part() : part)));

function limitsSection() {
  return section(
    'limits',
    'Limits at a glance',
    lead(
      'What each view needs, what it costs, and where it is blind. A blind spot is not a fault of the repo: it is a place nobody has looked yet.',
    ),
    h(
      'table',
      { class: 'gd-table' },
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          h('td', {}),
          ...[
            ['codebase', 'Architecture'],
            ['design', 'UX'],
            ['ui', 'UI'],
          ].map(([view, name]) => h('th', { scope: 'col' }, glyph(view), name)),
        ),
      ),
      h(
        'tbody',
        {},
        ...limits().map(([name, ...cells]) => h('tr', {}, h('th', { scope: 'row' }, name), ...cells.map(cell))),
      ),
    ),
    banner(
      null,
      'UI reads the code, and the walk reads the pixels',
      'The design spec reads the code: its contrast is of the colours the code pairs. Contrast as drawn comes from the last walk: the pixels under each line of text, at each place, in all four looks.',
    ),
  );
}

const STUDIES = 'https://github.com/kmhirsi/delamain/blob/main/docs/studies/README.md';

export const MEASURED = [
  [
    'Map',
    'Shards: Tier 1 runs, Tier 2 names the parts',
    'Gate on 20 of 20 fresh repos (Tier 3: 13 of 20); entry points 0.85 (Tier 3: 0.74); judge prefers Tier 3 on 5 of 20',
    '$1.08 a map (Tier 3: $2.25)',
  ],
  ['Passport', 'Tier 2', '0.86 on fresh repos (scripts: 0.51 on set B); bar 0.90 not reached', 'About $0.10 a repo'],
  ['UI', 'Tier 1', 'Best arm 0.79 on fresh repos, no stable winner (scripts: 0.61 on set B)', 'Cheapest tier'],
  [
    'UX',
    'The walk',
    'Cannot be read from code; walked in a container, a seeded account past the login wall',
    'One container a repo',
  ],
];

function measuredSection() {
  return section(
    'measured',
    'Measured',
    lead(
      'Each way of reading was scored against truth written before any arm ran, on repos drawn at random. The bar of each was set before the draw.',
    ),
    h(
      'table',
      { class: 'gd-table' },
      h('thead', {}, h('tr', {}, ...['', 'Method', 'Result', 'Cost'].map((name) => h('th', { scope: 'col' }, name)))),
      h(
        'tbody',
        {},
        ...MEASURED.map(([name, ...cells]) =>
          h('tr', {}, h('th', { scope: 'row' }, name), ...cells.map((text) => h('td', {}, text))),
        ),
      ),
    ),
    h(
      'p',
      {},
      'Method, raw files and related work: ',
      h('a', { href: STUDIES, target: '_blank', rel: 'noopener noreferrer' }, 'the studies'),
      '. When the open repo is Delamain, they are also under Studies in ',
      h('a', { href: '#health/docs/studies' }, 'the docs'),
      '.',
    ),
  );
}

export const KEPT = [
  ['docs/MAP.md', 'Architecture', 'You press Accept on the map draft', 'About 40 KB'],
  ['docs/STORIES.md', 'Architecture and UX', 'You press Accept on the stories draft', 'About 20 KB'],
  ['docs/design/', 'UI', 'You press Write or Update', '100 to 200 KB'],
  ['docs/agents/', 'Setup', 'Once, by npx delamain setup', 'A few KB'],
];

export const OWN = [
  [
    '.claude/swarm/',
    'Execution, Health, Architecture',
    'Each run: logs, rounds and proofs; the map and stories draft runs; the caches',
    '10 to 70 MB a feature',
  ],
  ['.claude/journeys/', 'UX', 'Each walk: frames, the map of places, the report', 'Reported after each walk'],
  ['.claude/journeys.out', 'UX', 'The log of the last walk', 'A few KB'],
];

export const READS = [
  ['codebase', 'Architecture', 'Git history, the tracked source, docs/MAP.md, docs/STORIES.md, GLOSSARY.md'],
  ['design', 'UX', 'The running app, docs/STORIES.md, .claude/journeys/'],
  ['ui', 'UI', 'The style code: CSS, tokens, theme files and components; docs/design/'],
  ['map', 'Map, Plan, Feature', 'The project board on GitHub, docs/agents/board.json, .claude/swarm/'],
  ['health', 'Health', 'The repo docs, its config and package files'],
];

const fileRows = (rows) =>
  rows.map(([file, view, when, size]) =>
    h(
      'tr',
      {},
      h('th', { scope: 'row' }, code(file)),
      h('td', { 'data-k': 'Written by' }, view),
      h('td', { 'data-k': 'When' }, when),
      h('td', { 'data-k': 'Size' }, size),
    ),
  );

const fileTable = (label, rows) =>
  h(
    'table',
    { class: 'gd-table gd-files', 'aria-label': label },
    h(
      'thead',
      {},
      h('tr', {}, ...['File', 'Written by', 'When', 'Size'].map((name) => h('th', { scope: 'col' }, name))),
    ),
    h('tbody', {}, ...fileRows(rows)),
  );

function filesSection() {
  return section(
    'files',
    'Files it reads and writes',
    lead(
      'Delamain writes two kinds of file. Docs go into git, and only when you press a button. Its own working files never go into git: on start it lists them in ',
      code('.git/info/exclude'),
      ', so your ',
      code('.gitignore'),
      ' stays as it is.',
    ),
    tagged('Into git, when you accept', chip('Committed', 'green'), fileTable('Docs in git', KEPT)),
    tagged('Out of git, always', chip('Ignored', 'blue'), fileTable('Working files out of git', OWN)),
    tagged(
      'What each view reads',
      null,
      h(
        'table',
        { class: 'gd-table', 'aria-label': 'What each view reads' },
        h(
          'tbody',
          {},
          ...READS.map(([view, name, what]) =>
            h('tr', {}, h('th', { scope: 'row' }, glyph(view), name), h('td', {}, what)),
          ),
        ),
      ),
    ),
    banner(
      'blue',
      'To take the space back',
      'Delete .claude/journeys/ at any time: the next walk makes it again. Delete .claude/swarm/ only when no swarm runs, and remove old worktrees with npx delamain swarm gc, never by hand.',
    ),
  );
}

export const WORDS = [
  ['Feature', 'A parent issue whose child tickets a swarm builds.'],
  ['Ticket', 'A child issue of a feature, with a status and a planned model on the board.'],
  ['Swarm', 'One run of a feature: each ticket through its stages in its own worktree.'],
  ['Part', 'A large piece of the product; a section of docs/MAP.md.'],
  ['Lens', 'What the Architecture canvas lights and lists: Structure, Stories or Code quality.'],
  ['Story', 'One thing a user can do with the app. Not a ticket.'],
  ['Place', 'Where a user is in the app: a view, or a panel or dialog over one.'],
  ['Frame', 'What the user sees at a step of a story.'],
  ['Way', 'A move from one place to another, with the control that made it.'],
  ['Variant', 'The app on one target in one colour scheme.'],
];

function wordsSection() {
  return section(
    'words',
    'Words',
    lead(
      'The views use these words and no others for the same things. The full list is the ',
      h('a', { href: '#health/docs/glossary' }, 'glossary'),
      ' of this repo.',
    ),
    h(
      'dl',
      { class: 'gd-words' },
      ...WORDS.flatMap(([term, text]) => [
        h('dt', {}, h('a', { href: `#health/docs/glossary/${term.toLowerCase()}` }, term)),
        h('dd', {}, text),
      ]),
    ),
  );
}

export const COMMANDS = [
  ['setup', 'npx delamain setup', 'Install the skills, labels, board, docs and code search in a repo'],
  ['health', 'npx delamain health', 'Check the repo is ready for agents; run it until every blocking check passes'],
  ['webui', 'npx delamain webui', 'Open this Web UI; --port picks the port'],
  ['design', 'npx delamain design [repo]', 'Read the design spec of a repo, grade it and write docs/design'],
  ['journeys', 'npx delamain journeys', 'Walk the stories in a browser and capture the frames'],
  ['swarm', 'npx delamain swarm <args>', 'Run or manage a swarm'],
  ['board', 'npx delamain board <args>', 'Read or update the project board'],
  ['check', 'npx delamain check', 'Run the format and lint gates of the repo'],
  ['init', 'npx delamain init', 'Install the agent skills only'],
];

function commandsSection() {
  return section(
    'commands',
    'Commands',
    lead('Everything the views do starts from one of these. Run them from the root of the repo.'),
    h(
      'table',
      { class: 'gd-table' },
      h('tbody', {}, ...COMMANDS.map(([, line, text]) => h('tr', {}, h('td', {}, code(line)), h('td', {}, text)))),
    ),
  );
}

const reveal = (root, arg) => revealSection(root, 'guide', RAIL, arg);

export function render(el, model, nav) {
  const arg = nav?.view === 'guide' ? nav.arg : parseHash(globalThis.location?.hash ?? '').arg;
  const drawn = el.querySelector(':scope > .gd');
  if (drawn) {
    reveal(drawn, arg);
    return;
  }
  const root = h(
    'div',
    { class: 'gd' },
    h(
      'header',
      { class: 'ui-head' },
      h('h1', {}, 'Guide'),
      h(
        'p',
        {},
        'How to start, and how Delamain sees a repo: what each view reads, who makes it, and what it cannot see.',
      ),
      h('span', { class: 'ui-grow' }),
      h('a', { class: 'button ghost', href: '#health/docs' }, 'The docs of this repo'),
    ),
    h(
      'div',
      { class: 'ui-body' },
      sectionRail('guide', 'Sections of the guide', RAIL, null),
      h(
        'div',
        { class: 'ui-main' },
        startSection(),
        viewsSection(),
        sightSection(),
        architectureSection(),
        uxSection(),
        uiSection(),
        limitsSection(),
        measuredSection(),
        filesSection(),
        wordsSection(),
        commandsSection(),
      ),
    ),
  );
  el.replaceChildren(root);
  reveal(root, arg);
}
