const MENU = { id: 'repos', name: 'Repo menu', in: 'home' };
const ROW = '#repo-menu:popover-open .repo-row';
const PHONE = {
  trigger: '#brand-open',
  go: async ({ page, tap }) => {
    await page.goto(`${new URL(page.url()).origin}/#home`);
    await page.locator('.home-repo').waitFor();
    await tap('#brand-open');
    await tap('.here-sheet [data-id="repo"]');
  },
};

const folder = '#repo-menu .repo-folder:has-text("notes")';

export default {
  id: 'home',
  order: 0,
  category: 'around',
  story: 'Start from Home',
  about: 'The first page of a repo: what it is, where it runs, and a question for the agent.',
  scene: 'tour',
  start: 'home',
  steps: [
    {
      id: 'welcome',
      action: 'The owner opens the app',
      caption: 'Home: what the repo is, in one line, and the agent, folded into its orb.',
      anchors: {
        repo: '.home-repo',
        passport: '.home-pass',
        agent: '.pet-meet',
        starters: '.home-starters',
      },
      notes: [
        { on: 'repo', text: 'The repo. It opens the menu of the repos.' },
        { on: 'passport', text: 'What the repo is and where it runs, on one line. Passport opens the rest.' },
        { on: 'agent', text: 'The agent, the first time. A click on the orb opens the chat.' },
        { on: 'starters', text: 'Questions to start with. When something waits, the first one goes to the Inbox.' },
      ],
    },
    {
      id: 'meet',
      action: 'clicks the orb',
      trigger: '.pet-meet-orb',
      lands: '.talk-input',
      go: ({ tap }) => tap('.pet-meet-orb'),
      settle: '.talk-input',
      caption: 'The orb opens into the chat box. From then on, Home shows the box.',
      anchors: { box: '.talk-input' },
      notes: [{ on: 'box', text: 'Any question about the repo or about Delamain, and what to do next.' }],
    },
    {
      id: 'passport',
      place: { id: 'passport', name: 'Passport', in: 'home' },
      action: 'presses Passport',
      trigger: '.home-pass-open',
      lands: '.home-passport',
      go: ({ tap }) => tap('.home-pass-open'),
      settle: 'dialog.home-sheet[open] .home-size',
      clip: true,
      caption:
        'The passport opens over the page: what the repo targets, how each fact is known, and what it is made of.',
      anchors: { passport: '.home-passport', targets: '.home-target', size: '.home-size', read: '.home-reading' },
      notes: [
        {
          on: 'targets',
          text: 'Where it runs. A solid ring was declared in a file, a dashed one inferred, a green one tested in CI.',
        },
        { on: 'size', text: 'Files and lines per language, with or without comments.' },
        { on: 'read', text: 'A model can read the repo more closely, for a price shown after.' },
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
      trigger: '.talk-input',
      go: async ({ page, tap, type }) => {
        await tap('.talk-input');
        await type('.talk-input', 'How do I start?');
        await page.keyboard.press('Enter');
      },
      settle: '.talk-log .talk-you ~ .talk-say',
      clip: true,
      caption: 'The agent answers in the chat. It reads the repo and changes nothing.',
      anchors: {
        you: '.talk-log .talk-you',
        answer: '.talk-log .talk-you ~ .talk-say',
      },
      notes: [
        { on: 'you', text: 'The question of the owner.' },
        { on: 'answer', text: 'The answer. When it points at a view, a card under it opens that view.' },
      ],
    },
    {
      id: 'new-chat',
      action: 'presses New chat',
      trigger: 'main button[aria-label="New chat"]',
      go: ({ tap }) => tap('main button[aria-label="New chat"]'),
      settle: '#chat-menu:popover-open',
      caption: 'New chat asks which kind: a plain chat with only the repo, or one with Delamain, which sees the page.',
      anchors: { menu: '#chat-menu' },
      notes: [{ on: 'menu', text: 'The same choice as the Chat button of the title bar. No running chat stops.' }],
    },
    {
      id: 'new-delamain',
      action: 'picks Delamain',
      trigger: '#chat-menu [data-row="delamain"]',
      go: ({ tap }) => tap('#chat-menu [data-row="delamain"]'),
      caption: 'A new chat with Delamain starts empty. The talk before it stays under Earlier chats.',
    },
    {
      id: 'starter',
      action: 'picks a starter',
      trigger: 'button.home-starter',
      go: ({ tap }) => tap('button.home-starter'),
      settle: '.talk-log .talk-you ~ .talk-say',
      caption: 'A starter is a question that is already written.',
    },
    {
      id: 'rail',
      action: 'presses Execution in the activity bar',
      trigger: '.activity a[href="#map"]',
      lands: '.ex-row',
      go: ({ tap }) => tap('.activity a[href="#map"]'),
      settle: '.ex-row',
      caption: 'The activity bar opens every view. Execution shows the feature that runs.',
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
      caption: 'The repos that were opened, and a folder picker to open another.',
      anchors: { list: '#repo-menu .repo-list', picker: '#repo-menu .repo-picker' },
      notes: [
        { on: 'list', text: 'Each repo with its folder, and whether its Web UI runs.' },
        { on: 'picker', text: 'It starts next to this repo. A git repo is marked, with its own Open.' },
      ],
    },
    {
      id: 'repos-browse',
      place: MENU,
      action: 'opens a folder to see the folders in it',
      trigger: folder,
      go: async ({ page, tap }) => {
        await page.locator(folder).first().waitFor();
        await tap(folder);
      },
      settle: '#repo-menu .repo-crumb[aria-current="location"][title$="notes"]',
      caption: 'Each part of the path is a button; each folder opens into its own folders.',
      anchors: { crumbs: '#repo-menu .repo-crumbs', folders: '#repo-menu .repo-folders' },
      notes: [
        { on: 'crumbs', text: 'The folder shown. Each part of the path goes back up to it.' },
        { on: 'folders', text: 'Only folders, with the git repos marked.' },
      ],
    },
    {
      id: 'repos-open',
      place: MENU,
      action: 'types a folder that does not exist, and presses Open',
      trigger: '#repo-menu .repo-open button',
      go: async ({ page, tap, type }) => {
        await tap('#repo-menu .repo-path');
        await page.locator('#repo-menu .repo-path').fill('');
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
      caption: 'The command box is a second way to the same menu. On a phone, the first is the Delamain mark.',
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
    {
      id: 'repos-hero',
      place: MENU,
      action: 'presses the name in the head of Home',
      trigger: '.home-repo',
      go: async ({ page, tap }) => {
        await page.evaluate(() => document.querySelector('#repo-menu:popover-open')?.hidePopover());
        await page.goto(`${new URL(page.url()).origin}/#home`);
        await page.locator('.home-repo').waitFor();
        await page.waitForTimeout(400);
        await tap('.home-repo');
      },
      settle: ROW,
      caption: 'The menu opens under the name that was pressed, not in a corner of the page.',
      anchors: { name: '.home-repo', list: '#repo-menu .repo-list' },
      notes: [{ on: 'list', text: 'Under the name, centred on it, kept on screen.' }],
    },
  ],
};
