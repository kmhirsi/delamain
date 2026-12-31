import { h, s } from '../../shell/dom.mjs';
import { parseHash } from '../../shell/router.mjs';
import { listenTips, marked, percent } from '../insights/viz.mjs';
import { sectionRail } from '../ui/ui-parts.mjs';
import { revealSection } from '../ui/ui-rail.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { guideContext } from './guide-context.mjs';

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
  git: [
    'M5.5 4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zM5.5 12a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zM13.5 5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z',
    'M4 5.5v5M12 6.5c0 2.5-3 2.5-5.5 3L4.6 10.6',
  ],
  health: ['M1.5 8h3l1.5-4 3 8 1.5-4h4'],
  machines: ['M2.25 2.25h11.5v4.5H2.25zM2.25 9.25h11.5v4.5H2.25zM4.5 4.5h.01M4.5 11.5h.01'],
  insights: ['M3.5 12.5V9M7 12.5V4M10.5 12.5V7M14 12.5V5.5M1.5 14.5h13'],
  remote: ['M8.5 11H1.75V3h11v2M4.5 13.5h4M10.75 7h3.5v6.5h-3.5z'],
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
  ['1 · Set up', 'Step by step, from who sees it to your rules', h('a', { href: '#start' }, 'Setup')],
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
      ['git', 'Git', 'What is not committed, on the map; branches, repos, worktrees, and what can go'],
    ],
  ],
  [
    'How it is going',
    'Check',
    [
      ['health', 'Health', 'Is the repo ready for agents, and its own docs'],
      ['machines', 'Machines', 'The computers that run the tests of this repo'],
      ['insights', 'Insights', 'Cost, results and lessons of the runs'],
      ['remote', 'Remote control', 'Delamain on your phone, through your own Tailscale network'],
    ],
  ],
];

const REMOTE = 'https://github.com/kmhirsi/delamain/blob/main/docs/REMOTE.md';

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
    h(
      'p',
      {},
      'Remote control opens from the PC and phone in the title bar: ',
      h('a', { href: REMOTE, target: '_blank', rel: 'noopener noreferrer' }, 'how to set it up, and why it is safe'),
      '. Never use Tailscale Funnel for Delamain.',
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
const PAPER = 'https://github.com/kmhirsi/delamain/blob/main/docs/DISCOVERY-PAPER.md';

export const MAP_E = [
  ['BiliSail', [3.663, 0, 0.167], [1.557, 1, 1], 'shards'],
  ['pandapipes', [0.829, 1, 1], [0.274, 1, 1], 'shards'],
  ['purchases-android', [3.767, 0, 0.444], [2.151, 1, 1], 'shards'],
  ['OpenIVS', [2.202, 1, 0.929], [0.651, 1, 1], 'tie'],
  ['yak-ops', [3.224, 0, 0.556], [3.648, 1, 0.889], 'shards'],
  ['opensky', [1.884, 1, 0.818], [0.332, 1, 0.909], 'tie'],
  ['hermit', [1.789, 1, 1], [0.336, 1, 1], 'tier3'],
  ['s23-ultra-tweaks', [1.511, 0, 1], [0.2, 1, 0.364], 'shards'],
  ['degenbot', [3.022, 0, 1], [2.486, 1, 1], 'shards'],
  ['H3-AutoVideo-Skillpack', [2.557, 0, 0.8], [0.469, 1, 0.8], 'shards'],
  ['yii2-framework', [1.062, 1, 0.5], [0.467, 1, 0.5], 'tie'],
  ['dobase', [2.84, 1, 0.6], [1.048, 1, 1], 'shards'],
  ['sao-100-floors', [2.21, 1, 0.953], [1.989, 1, 1], 'shards'],
  ['terraform-hcloud-kubernetes', [0.479, 1, 1], [0.056, 1, 0], 'tier3'],
  ['lodestar', [2.01, 0, 0.2], [1.669, 1, 0.6], 'tier3'],
  ['nekodrop', [3.48, 1, 0.286], [0.951, 1, 1], 'tier3'],
  ['shramko-goggles-link', [2.477, 1, 0.857], [1.335, 1, 1], 'shards'],
  ['mrv2', [2.629, 1, 1], [1.505, 1, 1], 'tie'],
  ['dsh-plugin-index', [2.122, 1, 0.667], [0.243, 1, 0.889], 'tier3'],
  ['aperture', [1.143, 1, 1], [0.319, 1, 1], 'shards'],
];

export const CLAIMS_D = [
  [
    'Passport',
    [
      [1, 0.781, 0.014],
      [2, 0.855, 0.101],
    ],
    0.51,
  ],
  [
    'UI',
    [
      [1, 0.7, 0.009],
      [2, 0.786, 0.055],
    ],
    0.612,
  ],
];

export const CLAIMS_BAR = 0.9;

export const usd = (value) => `$${(Math.round(Math.round(value * 1000) / 10) / 100).toFixed(2)}`;
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const at = (value, max) => `left:${(100 * value) / max}%`;
const tierChip = (n) => h('span', { class: `mp tier-${n}` }, `Tier ${n}`);

export function mapSummary(rows = MAP_E) {
  const arm = (i) => ({
    passed: rows.filter((repo) => repo[i][1]).length,
    cost: mean(rows.map((repo) => repo[i][0])),
    entry: mean(rows.map((repo) => repo[i][2])),
  });
  const picks = (pick) => rows.filter((repo) => repo[3] === pick).length;
  return {
    n: rows.length,
    tier3: arm(1),
    shards: arm(2),
    cheaper: rows.filter((repo) => repo[2][0] < repo[1][0]).length,
    judge: { shards: picks('shards'), tie: picks('tie'), tier3: picks('tier3') },
  };
}

const stat = (name, value, ...line) =>
  h('div', { class: 'stat' }, h('h2', {}, name), h('strong', {}, value), h('p', {}, ...line));

function dotCard({ title, note, max, ticks, tick, show, pick }) {
  const dotRow = (label, i) => {
    const average = mean(MAP_E.map((repo) => pick(repo[i])));
    const dots = MAP_E.map((repo) => {
      const map = repo[i];
      const failed = map[1] ? '' : ', failed the gate';
      return marked('i', {
        class: map[1] ? 'dot' : 'dot gd-failed',
        style: at(pick(map), max),
        tip: `${repo[0]}: ${show(pick(map))}${failed}`,
      });
    });
    const line = marked('b', { class: 'mean', style: at(average, max), tip: `Mean: ${show(average)}` });
    return h('li', {}, h('span', {}, label), h('div', { class: 'track' }, ...dots, line));
  };
  return h(
    'section',
    { class: 'card', 'aria-label': title },
    h(
      'header',
      {},
      h('h2', {}, title),
      h('p', { class: 'viz-key' }, 'Dot: one repo. Line: mean. Red: failed the gate.'),
    ),
    h(
      'div',
      { class: 'viz-body' },
      h('ol', { class: 'dots' }, dotRow(tierChip(3), 1), dotRow('Shards', 2)),
      h(
        'div',
        { class: 'x-axis', 'aria-hidden': 'true' },
        h('div', {}, ...ticks.map((value) => h('span', { style: at(value, max) }, tick(value)))),
      ),
      h('p', { class: 'viz-note' }, note),
    ),
  );
}

function judgeCard({ n, judge }) {
  const columns = [
    ['Shards better', judge.shards],
    ['Tie', judge.tie],
    ['Tier 3 better', judge.tier3],
  ].map(([name, count]) =>
    h(
      'li',
      {},
      marked(
        'div',
        { class: 'stack', tip: `${name}: ${count} of ${n} repos` },
        h('i', { style: `height:${(85 * count) / n}%` }),
        h('b', {}, `${count} of ${n}`),
      ),
      h('span', { 'aria-hidden': 'true' }, name),
    ),
  );
  return h(
    'section',
    { class: 'card', 'aria-label': 'Which map the judge prefers' },
    h(
      'header',
      {},
      h('h2', {}, 'Which map the judge prefers'),
      h('p', { class: 'viz-key' }, 'A blind judge, both maps of each repo.'),
    ),
    h('div', { class: 'viz-body' }, h('div', { class: 'columns single' }, h('ol', {}, ...columns))),
  );
}

function barRow(label, value, note, tier) {
  const name = tier ? `Tier ${tier}` : 'Scripts';
  return marked(
    'div',
    { tip: `${name}: ${value.toFixed(3)}, ${note}` },
    h('p', {}, h('span', {}, label), h('span', {}, h('b', {}, value.toFixed(3)), h('small', {}, ` · ${note}`))),
    h(
      'div',
      { class: 'gd-bar' },
      h('i', { class: tier ? `tier-${tier}` : null, style: `width:${100 * value}%` }),
      h('b', { class: 'gd-bar-mark', style: at(CLAIMS_BAR, 1) }),
    ),
  );
}

function claimsCard() {
  const groups = CLAIMS_D.flatMap(([axis, tiers, scripts]) => [
    h('b', { class: 'caps' }, axis),
    ...tiers.map(([tier, value, cost]) => barRow(tierChip(tier), value, `$${cost} a repo`, tier)),
    barRow('Scripts', scripts, 'set B', null),
  ]);
  return h(
    'section',
    { class: 'card', 'aria-label': 'Passport and UI, against the bar' },
    h(
      'header',
      {},
      h('h2', {}, 'Passport and UI, against the bar'),
      h('p', { class: 'viz-key' }, `Dashed: the bar, ${CLAIMS_BAR.toFixed(2)}.`),
    ),
    h(
      'div',
      { class: 'viz-body' },
      h('div', { class: 'bars' }, ...groups),
      h('p', { class: 'viz-note' }, 'Tiers on the fresh draw D; scripts on set B, for reference.'),
    ),
  );
}

const best = (axis) => Math.max(...CLAIMS_D.find(([name]) => name === axis)[1].map(([, value]) => value));

function measuredSection() {
  const sum = mapSummary();
  const { n, tier3: control, shards, judge } = sum;
  return section(
    'measured',
    'Measured',
    lead(
      'Each way of reading a repo was scored against truth written before any arm ran, on 20 repos drawn at random. The bar of each was set before the draw.',
    ),
    h(
      'div',
      { class: 'tiles' },
      stat('Map gate', `${shards.passed} of ${n}`, `shards · Tier 3: ${control.passed} of ${n}`),
      stat(
        'Cost a map',
        usd(shards.cost),
        'shards',
        h('span', { class: 'good' }, ` · −${percent(1 - shards.cost / control.cost)} on Tier 3`),
      ),
      stat('Entry points', shards.entry.toFixed(2), `shards · Tier 3: ${control.entry.toFixed(2)}`),
      stat('Judge prefers', 'Shards', `${judge.shards} of ${n} · Tier 3: ${judge.tier3}`),
      stat(
        'Passport',
        best('Passport').toFixed(3),
        'Tier 2',
        h('span', { class: 'bad' }, ` · bar ${CLAIMS_BAR.toFixed(2)}`),
      ),
      stat('UI', best('UI').toFixed(3), 'Tier 2', h('span', { class: 'bad' }, ` · bar ${CLAIMS_BAR.toFixed(2)}`)),
    ),
    h(
      'div',
      { class: 'gd-charts' },
      dotCard({
        title: 'Cost of a map',
        note: `Shards cost less on ${sum.cheaper} of ${n} repos.`,
        max: 4,
        ticks: [0, 1, 2, 3, 4],
        tick: (value) => `$${value}`,
        show: usd,
        pick: (map) => map[0],
      }),
      dotCard({
        title: 'Entry points found',
        note: 'Share of the true entry points the map names.',
        max: 1,
        ticks: [0, 0.25, 0.5, 0.75, 1],
        tick: (value) => value.toFixed(2),
        show: (value) => value.toFixed(2),
        pick: (map) => map[2],
      }),
      judgeCard(sum),
      claimsCard(),
    ),
    h(
      'p',
      {},
      'UX cannot be read from code: it is walked in a container, with a seeded account past the login wall. Method, raw files and related work: ',
      h('a', { href: STUDIES, target: '_blank', rel: 'noopener noreferrer' }, 'the studies'),
      ' and ',
      h('a', { href: PAPER, target: '_blank', rel: 'noopener noreferrer' }, 'the paper'),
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
  ['docs/agents/', 'Setup', 'Once, by delamain setup', 'A few KB'],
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
  ['.claude/journeys-runs.json', 'UX', 'The last walks and captures', 'A few KB'],
  ['.claude/design-spec-runs.json', 'UI', 'The last reads of the interface rules', 'A few KB'],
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
      'Delete .claude/journeys/ at any time: the next walk makes it again. Delete .claude/swarm/ only when no swarm runs, and remove old worktrees with delamain swarm gc, never by hand.',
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
  ['setup', 'delamain setup', 'Install the skills, labels, board and docs in a repo'],
  ['health', 'delamain health', 'Check the repo is ready for agents; run it until every blocking check passes'],
  ['webui', 'delamain webui', 'Open this Web UI; --port picks the port'],
  ['findings', 'delamain findings', 'List the architecture findings, or accept one as an exception with its reason'],
  ['design', 'delamain design [repo]', 'Read the design spec of a repo, grade it and write docs/design'],
  ['journeys', 'delamain journeys', 'Walk the stories in a browser and capture the frames'],
  ['swarm', 'delamain swarm <args>', 'Run or manage a swarm'],
  ['board', 'delamain board <args>', 'Read or update the project board'],
  ['check', 'delamain check', 'Run the format and lint gates of the repo'],
  ['init', 'delamain init --global', 'Install the skills and agents once, for all your repos'],
];

function commandsSection() {
  return section(
    'commands',
    'Commands',
    lead(
      'Everything the views do starts from one of these. Run them from the root of the repo. With no global install, write ',
      ref('npx @kmhirsi/delamain'),
      ' in place of ',
      ref('delamain'),
      '.',
    ),
    h(
      'table',
      { class: 'gd-table' },
      h('tbody', {}, ...COMMANDS.map(([, line, text]) => h('tr', {}, h('td', {}, code(line)), h('td', {}, text)))),
    ),
  );
}

const reveal = (root, arg) => {
  petSees('guide', guideContext({ arg, rail: RAIL }));
  return revealSection(root, 'guide', RAIL, arg);
};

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
  const tip = h('div', { class: 'tooltip', role: 'tooltip', hidden: true });
  listenTips(root, tip);
  root.append(tip);
  el.replaceChildren(root);
  reveal(root, arg);
}
