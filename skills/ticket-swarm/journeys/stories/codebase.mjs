// The Codebase view, on the source of the demo repo (`../demo.mjs`, `writeRepo`): a small notes app with its map
// and its stories. The shape of a step is in `idea-to-merge.mjs`.
import { inOrder } from '../in-order.mjs';

const lens = (name) => `button[data-lens="${name}"]`;
/** The canvas draws after the data: a step rests this long before its shot. */
const REST = 2500;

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
      settle: '.cb-finding',
      // A phone shows the map and the lenses, and no list of findings.
      on: { 'web-mobile': { settle: lens('structure') } },
      rest: REST,
      caption: 'Structure: the parts of the repo by tier, and how each relies on the others.',
      anchors: {
        lenses: lens('structure'),
        list: '.cb-group',
        finding: '.cb-finding',
        filter: 'main input',
        zoom: 'button[aria-label="Fit"]',
        detail: 'main button:has-text("Interfaces only")',
        legend: 'main button:has-text("Legend")',
        work: 'section.cb-work',
      },
      notes: [
        {
          on: 'work',
          text: 'Agents at work: each ticket in progress, its agent, and the area it changes. On the map, the blue #14 tag marks that area.',
        },
        { on: 'lenses', text: 'The lens, with the count of what it found.' },
        { on: 'list', text: 'To look at: the findings by kind, the most important first.' },
        { on: 'finding', text: 'A finding. A click flies the camera to it.' },
        { on: 'filter', text: 'Keeps the findings of one part, file or word.' },
        { on: 'zoom', text: 'Zoom and fit. The wheel zooms, a drag moves, and 0 fits.' },
        { on: 'detail', text: 'Everything, or only the interfaces between the parts.' },
        { on: 'legend', text: 'What each colour and line means.' },
      ],
    },
    {
      id: 'finding',
      place: { id: 'finding', name: 'A finding', in: 'codebase' },
      action: 'clicks the first finding',
      trigger: '.cb-finding',
      go: ({ tap }) => tap('.cb-finding'),
      on: {
        'web-mobile': { none: 'A phone does not list the findings of a lens: it shows the map and the lenses only.' },
      },
      settle: 'main button:has-text("Copy fix prompt")',
      rest: REST,
      clip: true,
      caption: 'A finding in place: Pages reaches into Store past its interface.',
      anchors: {
        copy: 'main button:has-text("Copy fix prompt")',
        out: 'main button:has-text("Zoom out")',
        review: 'main button:has-text("Numbers and review")',
      },
      notes: [
        { on: 'copy', text: 'A prompt that fixes this finding, to hand to an agent.' },
        { on: 'out', text: 'Back to the whole repo.' },
        { on: 'review', text: 'The numbers of the part, and a review of it by an agent.' },
      ],
    },
    {
      id: 'copy',
      place: { id: 'fix-prompt', name: 'Fix prompt copied', in: 'codebase' },
      action: 'presses Copy fix prompt',
      trigger: 'main button:has-text("Copy fix prompt")',
      go: ({ tap }) => tap('main button:has-text("Copy fix prompt")'),
      on: {
        'web-mobile': { none: 'A phone does not list the findings of a lens: it shows the map and the lenses only.' },
      },
      settle: 'main button:has-text("Zoom out")',
      rest: REST,
      clip: true,
      caption: 'The prompt of the finding is on the clipboard, ready for an agent.',
      anchors: { out: 'main button:has-text("Zoom out")' },
      notes: [{ on: 'out', text: 'Back to the whole repo.' }],
    },
    {
      id: 'numbers',
      place: { id: 'part-panel', name: 'The panel of a part', in: 'codebase' },
      action: 'presses Numbers and review',
      trigger: 'main button:has-text("Numbers and review")',
      go: ({ tap }) => tap('main button:has-text("Numbers and review")'),
      on: {
        'web-mobile': { none: 'A phone does not list the findings of a lens: it shows the map and the lenses only.' },
      },
      settle: '.cb-fix',
      rest: REST,
      clip: true,
      caption: 'The panel of the part: its numbers, what it offers, and Plan a fix, which seeds a plan of the fix.',
      anchors: { fix: '.cb-fix' },
      notes: [{ on: 'fix', text: 'Opens the Plan view with the fix as the idea. Nothing is written yet.' }],
    },
    {
      id: 'crumb',
      place: { id: 'part-panel', name: 'The panel of a part', in: 'codebase' },
      action: 'presses the repo in the breadcrumb',
      trigger: '.cb-crumbs a',
      go: ({ tap }) => tap('.cb-crumbs a'),
      on: {
        'web-mobile': { none: 'A phone does not list the findings of a lens: it shows the map and the lenses only.' },
      },
      rest: REST,
      clip: true,
      caption: 'The first crumb is the repo: it leaves the part and shows the whole map.',
      anchors: { crumbs: '.cb-crumbs' },
      notes: [],
    },
    {
      id: 'stories',
      place: { id: 'lens-stories', name: 'Lens: stories', in: 'codebase' },
      action: 'picks the Stories lens and a story',
      trigger: lens('stories'),
      go: async ({ tap }) => {
        await tap(lens('stories'));
        await tap('main li button');
      },
      settle: '.cb-step',
      rest: REST,
      clip: true,
      caption: 'Stories: what a person does with the product, as a path through the code.',
      anchors: { story: 'main li button', step: '.cb-step', gap: '.cb-step.unclear' },
      notes: [
        { on: 'story', text: 'The stories of docs/STORIES.md.' },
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
      caption: 'Security: where the product takes input from outside, and what it trusts.',
      anchors: { lens: lens('security'), list: 'main h2:has-text("To look at")' },
      notes: [
        { on: 'lens', text: 'The same map, read for what crosses the edge of the product.' },
        { on: 'list', text: 'Nothing to look at in a repo this small.' },
      ],
    },
    {
      id: 'interfaces',
      place: { id: 'lens-interfaces', name: 'Interfaces only', in: 'codebase' },
      action: 'goes back to Structure and presses Interfaces only',
      trigger: 'main button:has-text("Interfaces only")',
      go: async ({ tap }) => {
        await tap(lens('structure'));
        await tap('main button:has-text("Interfaces only")');
        await tap('main button:has-text("Legend")');
      },
      rest: REST,
      clip: true,
      caption: 'Only the interfaces: what each part offers to the others, with the legend open.',
      anchors: { detail: 'main button:has-text("Interfaces only")', legend: 'main button:has-text("Legend")' },
      notes: [
        { on: 'detail', text: 'The inside of each part is folded away.' },
        { on: 'legend', text: 'The legend of the map.' },
      ],
    },
    {
      id: 'zoom',
      place: { id: 'zoomed', name: 'Zoomed map', in: 'codebase' },
      action: 'zooms in, zooms out, fits the map and shows everything again',
      trigger: 'button[aria-label="Zoom in"]',
      go: async ({ tap }) => {
        await tap('button[aria-label="Zoom in"]');
        await tap('button[aria-label="Zoom out"]');
        await tap('button[aria-label="Fit"]');
        await tap('main button:has-text("Everything")');
      },
      on: { 'web-mobile': { none: 'A phone zooms the map with two fingers: it has no buttons for it.' } },
      rest: REST,
      clip: true,
      caption: 'The camera: zoom in, zoom out and fit. Everything shows the inside of each part again.',
      anchors: { zoom: 'button[aria-label="Zoom in"]', fit: 'button[aria-label="Fit"]' },
      notes: [{ on: 'zoom', text: 'The wheel zooms too, a drag moves the map, and 0 fits.' }],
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
      on: {
        'web-mobile': { none: 'A phone does not list the findings of a lens: it shows the map and the lenses only.' },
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
      action: 'picks Code quality and folds Unused exports',
      trigger: lens('quality'),
      go: async ({ tap }) => {
        await tap(lens('quality'));
        await tap('.cb-group:has(.cb-group-name:text-is("Unused exports"))');
      },
      on: {
        'web-mobile': { none: 'A phone does not list the findings of a lens: it shows the map and the lenses only.' },
      },
      rest: REST,
      clip: true,
      caption: 'Thin modules is a long group: it shows eight rows and says how many more.',
      anchors: { group: '.cb-group' },
      notes: [],
    },
    {
      id: 'show-more',
      place: { id: 'show-more', name: 'A long group', in: 'codebase' },
      action: 'presses Show more under a long group',
      trigger: '.cb-more',
      go: ({ tap }) => tap('.cb-more'),
      on: {
        'web-mobile': { none: 'A phone does not list the findings of a lens: it shows the map and the lenses only.' },
      },
      rest: REST,
      clip: true,
      caption: 'A group shows eight rows; Show more lists the rest.',
      anchors: { group: '.cb-group' },
      notes: [],
    },
    {
      id: 'plan-fix',
      place: { id: 'part-panel', name: 'The panel of a part', in: 'codebase' },
      action: 'goes back to the part and presses Plan a fix',
      trigger: '.cb-fix',
      go: async ({ tap }) => {
        await tap('.cb-finding');
        await tap('main button:has-text("Numbers and review")');
        await tap('.cb-fix');
      },
      on: {
        'web-mobile': { none: 'A phone does not list the findings of a lens: it shows the map and the lenses only.' },
      },
      rest: REST,
      clip: true,
      caption: 'Plan a fix opens the Plan view with the finding as its idea.',
      anchors: {},
      notes: [],
    },
  ],
};
