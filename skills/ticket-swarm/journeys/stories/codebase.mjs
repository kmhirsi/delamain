import { inOrder } from '../in-order.mjs';

const lens = (name) => `button[data-lens="${name}"]`;
const REST = 2500;
const LOOK = 'main .cb-look';
const LAYERS = 'main summary[aria-label="What the map shows"]';
const OUT = 'main a[aria-label="Whole repo (Esc)"]';
const layer = (name) => `main input[aria-label="${name}"]`;
const fold = (id) => `main .cb-box [data-part="${id}"] > summary`;

export default {
  id: 'codebase',
  order: 9,
  category: 'repo',
  story: 'Read the codebase as a map',
  about: 'The repo as its parts, from the user inward: structure, user stories, code quality and security.',
  scene: 'tour',
  start: 'codebase',
  steps: [
    {
      id: 'structure',
      action: 'The owner opens Codebase',
      settle: LOOK,
      rest: REST,
      on: {
        'web-mobile': {
          notes: [
            { on: 'look', text: 'How many findings there are. They are listed under the map.' },
            { on: 'zoom', text: 'Zoom and fit: the buttons, or a pinch. A drag moves the map.' },
          ],
        },
      },
      caption:
        'Structure: the parts of the repo by tier. Each is as large as its files, a bar says how clear its interface is, and an icon what is wrong.',
      anchors: {
        lenses: lens('structure'),
        look: LOOK,
        zoom: 'button[aria-label="Fit"]',
        layers: LAYERS,
        pick: 'main .kit-pick > summary',
        work: 'section.cb-work',
      },
      notes: [
        {
          on: 'work',
          text: 'Agents at work: each ticket in progress, its agent, and the area it changes. On the map, the blue #14 tag marks that area.',
        },
        { on: 'pick', text: 'The parts by tier, and a search over parts, areas and files.' },
        { on: 'lenses', text: 'The lens: structure, stories, code quality, security, or what changed.' },
        { on: 'look', text: 'How many findings this lens has. A click lists them.' },
        {
          on: 'layers',
          text: 'Every wire, only the interfaces, the tests and the data, one language, and the legend.',
        },
        { on: 'zoom', text: 'Zoom and fit. The wheel zooms, a drag moves, and 0 fits.' },
      ],
    },
    {
      id: 'look',
      place: { id: 'to-look-at', name: 'To look at', in: 'codebase' },
      action: 'presses to look at',
      trigger: LOOK,
      go: ({ tap }) => tap(LOOK),
      settle: '.cb-finding',
      rest: REST,
      clip: true,
      caption: 'To look at: the findings by kind, the most important first, in a box over the map.',
      anchors: { list: '.cb-group', finding: '.cb-finding', filter: '.cb-findings input' },
      notes: [
        { on: 'list', text: 'The findings by kind.' },
        { on: 'finding', text: 'A finding. A click flies the camera to it.' },
        { on: 'filter', text: 'Keeps the findings of one part, file or word.' },
      ],
    },
    {
      id: 'finding',
      place: { id: 'finding', name: 'A finding', in: 'codebase' },
      action: 'clicks the first finding',
      trigger: '.cb-finding',
      go: ({ tap }) => tap('.cb-finding'),
      settle: 'main button:has-text("Copy the fix for an agent")',
      rest: REST,
      clip: true,
      caption: 'A finding in place: Pages reaches into Store past its interface.',
      anchors: {
        copy: 'main button:has-text("Copy the fix for an agent")',
        out: OUT,
        numbers: fold('numbers'),
      },
      notes: [
        { on: 'copy', text: 'A prompt that fixes this finding, to hand to an agent.' },
        { on: 'out', text: 'Back to the whole repo.' },
        {
          on: 'numbers',
          text: 'The numbers of the part. Under it, who relies on it, its files, and a review by an agent.',
        },
      ],
    },
    {
      id: 'copy',
      place: { id: 'fix-prompt', name: 'Fix prompt copied', in: 'codebase' },
      action: 'presses Copy the fix for an agent',
      trigger: 'main button:has-text("Copy the fix for an agent")',
      go: ({ tap }) => tap('main button:has-text("Copy the fix for an agent")'),
      settle: OUT,
      rest: REST,
      clip: true,
      caption: 'The prompt of the finding is on the clipboard, ready for an agent.',
      anchors: { out: OUT },
      notes: [{ on: 'out', text: 'Back to the whole repo.' }],
    },
    {
      id: 'numbers',
      place: { id: 'part-panel', name: 'The box of a part', in: 'codebase' },
      action: 'opens Numbers',
      trigger: fold('numbers'),
      go: ({ tap }) => tap(fold('numbers')),
      settle: '.cb-fix',
      rest: REST,
      clip: true,
      caption:
        'The box of the part: its numbers, one section open at a time, and Plan a fix, which seeds a plan of the fix.',
      anchors: { fix: '.cb-fix' },
      notes: [{ on: 'fix', text: 'Opens the Plan view with the fix as the idea. Nothing is written yet.' }],
    },
    {
      id: 'crumb',
      place: { id: 'to-look-at', name: 'To look at', in: 'codebase' },
      action: 'closes the box of the part',
      trigger: OUT,
      go: ({ tap }) => tap(OUT),
      rest: REST,
      clip: true,
      caption: 'The box closes, and the map is the whole repo again.',
      anchors: { pick: 'main .kit-pick > summary' },
      notes: [],
    },
    {
      id: 'stories',
      place: { id: 'lens-stories', name: 'Lens: stories', in: 'codebase' },
      action: 'picks the Stories lens and a story',
      trigger: lens('stories'),
      go: async ({ tap }) => {
        await tap(lens('stories'));
        await tap('main .cb-stories button');
      },
      settle: '.cb-step',
      rest: REST,
      clip: true,
      caption: 'Stories: what a person does with the product, as a path through the code.',
      anchors: { step: '.cb-step', gap: '.cb-step.unclear' },
      notes: [
        { on: 'step', text: 'A step, with the part and the file where it happens.' },
        { on: 'gap', text: 'A step that crosses a contract that is not clear.' },
      ],
    },
    {
      id: 'quality',
      place: { id: 'lens-quality', name: 'Lens: quality', in: 'codebase' },
      action: 'picks the Code quality lens',
      trigger: lens('quality'),
      go: ({ tap }) => tap(lens('quality')),
      settle: 'main button:has-text("Measure coverage")',
      rest: REST,
      clip: true,
      caption: 'Code quality: thin modules, unused exports, and the test coverage of each part.',
      anchors: { coverage: 'main button:has-text("Measure coverage")', list: '.cb-group', finding: '.cb-finding' },
      notes: [
        { on: 'coverage', text: 'Runs the tests with coverage, and paints each part with its share.' },
        { on: 'list', text: 'The findings of this lens.' },
        { on: 'finding', text: 'A module that offers as many names as it has lines hides little.' },
      ],
    },
    {
      id: 'coverage',
      place: { id: 'lens-quality', name: 'Lens: quality', in: 'codebase' },
      action: 'presses Measure coverage',
      trigger: 'main button:has-text("Measure coverage")',
      go: ({ tap }) => tap('main button:has-text("Measure coverage")'),
      rest: REST,
      clip: true,
      caption: 'The tests run with coverage in the demo repo, which has none to run.',
      anchors: { coverage: 'main button:has-text("Measure coverage")' },
      notes: [],
    },
    {
      id: 'security',
      place: { id: 'lens-security', name: 'Lens: security', in: 'codebase' },
      action: 'picks the Security lens',
      trigger: lens('security'),
      go: ({ tap }) => tap(lens('security')),
      rest: REST,
      clip: true,
      caption: 'Security: what we protect, from whom, and how they could get at it.',
      anchors: { lens: lens('security'), list: LOOK },
      notes: [
        { on: 'lens', text: 'The same map, read for what crosses the edge of the product.' },
        { on: 'list', text: 'The demo repo has no threat model yet, and the view says so.' },
      ],
    },
    {
      id: 'interfaces',
      place: { id: 'lens-interfaces', name: 'Interfaces only', in: 'codebase' },
      action: 'goes back to Structure and presses Interfaces only',
      trigger: LAYERS,
      go: async ({ tap }) => {
        await tap(lens('structure'));
        await tap(LAYERS);
        await tap(layer('Interfaces only'));
        await tap('main .cb-legend > summary');
      },
      rest: REST,
      clip: true,
      caption: 'Only the interfaces: what each part offers to the others, with the legend open.',
      anchors: { detail: layer('Interfaces only'), legend: 'main .cb-legend > summary' },
      notes: [
        { on: 'detail', text: 'The inside of each part is folded away.' },
        { on: 'legend', text: 'The legend of the map.' },
      ],
    },
    {
      id: 'zoom',
      place: { id: 'zoomed', name: 'Zoomed map', in: 'codebase' },
      action: 'closes the layers, zooms in, zooms out, fits the map and shows everything again',
      trigger: LAYERS,
      go: async ({ tap }) => {
        await tap(LAYERS);
        await tap('button[aria-label="Zoom in"]');
        await tap('button[aria-label="Zoom out"]');
        await tap('button[aria-label="Fit"]');
        await tap(LAYERS);
        await tap(layer('Interfaces only'));
        await tap(LAYERS);
      },
      rest: REST,
      clip: true,
      caption: 'The camera: zoom in, zoom out and fit. Everything shows the inside of each part again.',
      anchors: { zoom: 'button[aria-label="Zoom in"]', fit: 'button[aria-label="Fit"]' },
      notes: [{ on: 'zoom', text: 'The wheel zooms too, a drag moves the map, and 0 fits.' }],
      on: {
        'web-mobile': {
          notes: [{ on: 'zoom', text: 'A pinch zooms too, a drag moves the map, and Fit fits it.' }],
        },
      },
    },
    {
      id: 'groups',
      place: { id: 'groups', name: 'The groups of findings', in: 'codebase' },
      action: 'folds the groups of findings of Structure',
      trigger: '.cb-group',
      go: async ({ tap, page }) => {
        await tap(lens('structure'));
        const names = await page.locator('.cb-group .cb-group-name').allInnerTexts();
        await inOrder(names, (name) => tap(`.cb-group:has(.cb-group-name:text-is("${name}"))`));
      },
      rest: REST,
      clip: true,
      caption: 'Each group of findings folds with a click on its name: cycles, unused names, uses around an interface.',
      anchors: { group: '.cb-group' },
      notes: [{ on: 'group', text: 'A click folds the group, and a second click opens it.' }],
    },
    {
      id: 'long',
      place: { id: 'show-more', name: 'A long group', in: 'codebase' },
      action: 'picks Code quality and opens Thin modules, under the hints',
      trigger: lens('quality'),
      go: async ({ tap }) => {
        await tap(lens('quality'));
        await tap('.cb-group:has(.cb-group-name:text-is("Thin modules"))');
      },
      rest: REST,
      clip: true,
      caption:
        'The hints are closed at first. Thin modules is a long group: it shows eight rows and says how many more.',
      anchors: { group: '.cb-group' },
      notes: [],
    },
    {
      id: 'show-more',
      place: { id: 'show-more', name: 'A long group', in: 'codebase' },
      action: 'presses Show more under a long group',
      trigger: '.cb-more',
      go: ({ tap }) => tap('.cb-more'),
      rest: REST,
      clip: true,
      caption: 'A group shows eight rows; Show more lists the rest.',
      anchors: { group: '.cb-group' },
      notes: [],
    },
    {
      id: 'plan-fix',
      place: { id: 'part-panel', name: 'The box of a part', in: 'codebase' },
      action: 'goes back to the part and presses Plan a fix',
      trigger: '.cb-fix',
      go: async ({ tap }) => {
        await tap('.cb-finding');
        await tap('.cb-fix');
      },
      rest: REST,
      clip: true,
      caption: 'Plan a fix opens the Plan view with the finding as its idea.',
      anchors: {},
      notes: [],
    },
  ],
};
