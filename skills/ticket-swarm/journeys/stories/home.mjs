// The story `Start from Home` of docs/STORIES.md, on the demo repo while its feature runs (`../demo.mjs`, scene
// `tour`): the first page of a repo with its passport, a question to the agent (the stand-in answers it), a tile of
// the status row, and the menu of the repos. The shape of a step is in `idea-to-merge.mjs`.
const MENU = { id: 'repos', name: 'Repo menu', in: 'home' };
const ROW = '#repo-menu:popover-open .repo-row';
/** A phone hides the name of the title bar: the name on Home opens the same menu. */
const PHONE = {
  trigger: '.home-repo',
  go: async ({ page, tap }) => {
    await page.goto(`${new URL(page.url()).origin}/#home`);
    await page.locator('.home-repo').waitFor();
    await tap('.home-repo');
  },
};

export default {
  id: 'home',
  order: 0,
  category: 'around',
  story: 'Start from Home',
  about: 'The first page of a repo: what it is, where it runs, a question for the agent, and a look at every view.',
  scene: 'tour',
  start: 'home',
  steps: [
    {
      id: 'welcome',
      action: 'The owner opens the app',
      caption: 'Home: what the repo is, in one line, and a box to ask what to do next.',
      anchors: {
        repo: '.home-repo',
        passport: '.home-pass',
        box: '.home-input',
        starters: '.home-starters',
        status: '.home-row',
      },
      notes: [
        { on: 'repo', text: 'The repo. It opens the menu of the repos.' },
        { on: 'passport', text: 'What the repo is and where it runs, read from the repo itself.' },
        { on: 'box', text: 'Any question about the repo or about Delamain, and what to do next.' },
        { on: 'starters', text: 'Questions to start with.' },
        { on: 'status', text: 'One tile for each view: a quick look, with no control of its own.' },
      ],
    },
    {
      id: 'passport',
      place: { id: 'passport', name: 'Passport', in: 'home' },
      action: 'presses Passport',
      trigger: '.home-pass-open',
      lands: '.home-passport',
      go: ({ tap }) => tap('.home-pass-open'),
      settle: '.home-passport',
      clip: true,
      caption: 'The passport: what the repo targets, with how each fact is known, and what it is made of.',
      anchors: { passport: '.home-passport', targets: '.home-target', made: '.home-langs' },
      notes: [
        { on: 'targets', text: 'Where it runs: tested in CI, declared in a file, or inferred from the layout.' },
        { on: 'made', text: 'The languages, by share of the files.' },
      ],
    },
    {
      id: 'passport-close',
      action: 'closes the passport',
      trigger: '[aria-label="Close the passport"]',
      go: ({ tap }) => tap('[aria-label="Close the passport"]'),
      caption: 'The passport closes; the talk stays.',
    },
    {
      id: 'ask',
      action: 'types a question and sends it',
      trigger: '.home-input',
      go: async ({ page, tap, type }) => {
        await tap('.home-input');
        await type('.home-input', 'How do I start?');
        await page.keyboard.press('Enter');
      },
      settle: '.home-talk .home-said:nth-child(3)',
      clip: true,
      caption: 'The agent answers in the chat. It reads the repo and changes nothing.',
      anchors: { you: '.home-talk .home-said:nth-child(2)', answer: '.home-talk .home-said:nth-child(3)' },
      notes: [
        { on: 'you', text: 'The question of the owner.' },
        { on: 'answer', text: 'The answer. When it points at a view, a card under it opens that view.' },
      ],
    },
    {
      id: 'new-chat',
      action: 'presses New chat',
      trigger: '.home-new',
      go: ({ tap }) => tap('.home-new'),
      caption: 'New chat forgets the talk and starts again.',
    },
    {
      id: 'starter',
      action: 'picks a starter',
      trigger: '.home-starter',
      go: ({ tap }) => tap('.home-starter'),
      settle: '.home-talk .home-said:nth-child(3)',
      caption: 'A starter is a question that is already written.',
    },
    {
      id: 'tile',
      action: 'presses the tile of Execution',
      trigger: '.home-row .card[href="#map"]',
      lands: '.lane',
      go: ({ tap }) => tap('.home-row .card[href="#map"]'),
      settle: '.lane',
      caption: 'A tile opens its view. The Map shows the feature that runs.',
    },
    {
      id: 'home-back',
      action: 'presses Home in the activity bar',
      trigger: '.activity a[href="#home"]',
      lands: '.home-repo',
      go: ({ tap }) => tap('.activity a[href="#home"]'),
      settle: '.home-repo',
      caption: 'Home is the first place of the activity bar: the way back from any view.',
    },
    {
      id: 'repos',
      place: MENU,
      action: 'presses the name of the repo',
      trigger: '#repo-name',
      go: async ({ page, tap }) => {
        await page.goto(`${new URL(page.url()).origin}/#home`);
        await page.locator('.home-repo').waitFor();
        await tap('#repo-name');
      },
      on: { 'web-mobile': PHONE },
      settle: ROW,
      clip: true,
      caption: 'The repos that were opened. This one is open here; another one opens in its own Web UI.',
      anchors: { list: '#repo-menu .repo-list', form: '#repo-menu .repo-open' },
      notes: [
        { on: 'list', text: 'Each repo with its folder, and whether its Web UI runs.' },
        { on: 'form', text: 'The full path of any folder of a git repo opens that repo.' },
      ],
    },
    {
      id: 'repos-open',
      place: MENU,
      action: 'types a folder that does not exist, and presses Open',
      trigger: '#repo-menu .repo-open button',
      go: async ({ tap, type }) => {
        await tap('#repo-menu .repo-path');
        await type('#repo-menu .repo-path', '/there/is/no/such/folder');
        await tap('#repo-menu .repo-open button');
      },
      settle: '#repo-menu .repo-status[data-tone="red"]',
      caption: 'A path that is no folder is refused in one sentence, and nothing starts.',
      anchors: { why: '#repo-menu .repo-status' },
      notes: [{ on: 'why', text: 'Why it did not open.' }],
    },
    {
      id: 'repos-command',
      action: 'finds Switch repo in the command box',
      trigger: '#command',
      lands: 'dialog[open]',
      go: async ({ page, tap }) => {
        await page.keyboard.press('Escape');
        await tap('#command');
        await page.keyboard.type('switch');
      },
      settle: '[data-id="repos"]',
      clip: true,
      caption: 'On a phone the title bar has no name: the command box is the way to the same menu.',
      anchors: { command: '[data-id="repos"]' },
      notes: [{ on: 'command', text: 'Switch repo opens the menu of the repos.' }],
    },
    {
      id: 'repos-command-run',
      place: MENU,
      action: 'presses Switch repo',
      trigger: '[data-id="repos"]',
      go: async ({ tap }) => {
        await tap('[data-id="repos"]');
      },
      settle: ROW,
      caption: 'The same menu of the repos, from the command box.',
      anchors: { list: '#repo-menu .repo-list' },
      notes: [{ on: 'list', text: 'The repos that were opened.' }],
    },
  ],
};
