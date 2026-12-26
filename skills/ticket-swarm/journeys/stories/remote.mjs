import { AGENT_BOX, OPEN, ROW, agent, boxOf, card, fold } from '../marks.mjs';

const TICKET = 14;
const AT_PC = 'Done at the PC: the phone comes in once Remote control is on.';
const ON_PHONE = 'Only a phone has the Delamain sheet; the PC has the bars.';
const IN_EDITOR = 'At the PC a file opens in the editor, not in Delamain.';
const pc = (why) => ({ 'web-pc': { none: why } });
const phone = (why) => ({ 'web-mobile': { none: why } });

const SWITCH = '.remote-main input';
const step = (n) => `.remote-setup li:nth-child(${n})`;
const page = (name) => `.remote[data-page="${name}"]`;
const other = '.remote-open label:has-text("recipes")';
const VIEWER = 'dialog.fv[open]';
const SHEET = 'dialog.here-sheet[open]';
const CHANGED = `${fold('changes')} .ex-files`;
const MENU = '#repo-menu:popover-open';

const closeViewer = async ({ page: view, tap }) => {
  await tap(`${VIEWER} button[aria-label="Close"]`);
  await view.locator(VIEWER).waitFor({ state: 'detached' });
};

export default {
  id: 'remote',
  order: 46,
  category: 'around',
  story: 'Use Delamain from the phone',
  about: 'Tailscale set up once, one switch, and then the same Delamain on the phone: its sheet, its repos, its files.',
  scene: 'tour',
  start: 'home',
  remote: {
    'web-pc': { tailscale: { state: 'NeedsLogin', https: false, phone: false } },
    'web-mobile': { on: true },
  },
  steps: [
    {
      id: 'welcome',
      action: 'The owner opens the app',
      settle: '.home-repo',
      caption: 'Home, with the Remote control mark in the title bar: a PC and a phone, grey while it is off.',
      anchors: { mark: '#remote-mark' },
      notes: [{ on: 'mark', text: 'Grey is off, blue is on. It opens Remote control.' }],
      on: {
        'web-mobile': {
          caption: 'The same Home, at the address of the PC in the Tailscale network of the owner.',
          anchors: { brand: '#brand-open' },
          notes: [{ on: 'brand', text: 'The Delamain mark opens a sheet with what the bars leave out here.' }],
        },
      },
    },
    {
      id: 'setup',
      action: 'presses the Remote control mark',
      trigger: '#remote-mark',
      lands: '.remote-setup',
      go: ({ tap }) => tap('#remote-mark'),
      settle: step(2),
      caption: 'What is missing comes first: four steps, and the switch stays off until the three it needs are done.',
      anchors: { steps: '.remote-setup', switch: '.remote-main', safe: '.remote-safe' },
      notes: [
        { on: 'steps', text: 'Delamain only looks. The owner installs, signs in and allows, each with one link.' },
        { on: 'safe', text: 'Who can get in, before anything is turned on.' },
      ],
      on: phone(AT_PC),
    },
    {
      id: 'sign-in',
      action: 'signs in to Tailscale',
      trigger: step(2),
      go: ({ tailscale }) => tailscale({ state: 'Running' }),
      settle: `${step(2)}.done`,
      clip: true,
      caption: 'The step ticks by itself, a few seconds after it is done.',
      on: phone(AT_PC),
    },
    {
      id: 'https',
      action: 'allows HTTPS certificates in Tailscale',
      trigger: step(3),
      go: ({ tailscale }) => tailscale({ https: true }),
      settle: `${SWITCH}:not(:disabled)`,
      caption: 'That was the last step the switch needs. The phone can come later.',
      anchors: { switch: '.remote-main', left: step(4) },
      notes: [{ on: 'left', text: 'The app on the phone, with the same account.' }],
      on: phone(AT_PC),
    },
    {
      id: 'phone-app',
      action: 'signs in on the phone with the same account',
      trigger: step(4),
      go: ({ tailscale }) => tailscale({ phone: true }),
      settle: page('off'),
      caption: 'Everything is ready: what the switch does, and what it never does.',
      anchors: { facts: '.remote-safe', awake: '.remote-awake' },
      notes: [{ on: 'awake', text: 'A sleeping PC cannot be reached, so Delamain keeps an idle one awake.' }],
      on: phone(AT_PC),
    },
    {
      id: 'on',
      action: 'turns on Remote control',
      trigger: '.remote-main',
      lands: '.remote-open',
      go: ({ tap }) => tap(SWITCH),
      settle: '.remote-code svg',
      clip: true,
      caption: 'The PC lights up, and this repo has an address with its QR code.',
      anchors: { code: '.remote-code', safe: '.remote-safe' },
      notes: [
        { on: 'code', text: 'The camera of the phone opens it. The address works only in this Tailscale network.' },
        { on: 'safe', text: 'Only the login of the owner, never the public internet, closed to the Wi-Fi.' },
      ],
      on: phone(AT_PC),
    },
    {
      id: 'code',
      action: 'picks another repo that runs',
      trigger: other,
      go: ({ tap }) => tap(other),
      settle: '.remote-code svg[aria-label$="recipes"]',
      caption: 'The code and the address switch to that repo. Each repo keeps its own address.',
      anchors: { repos: '.remote-open fieldset', address: '.remote-open .remote-copy' },
      notes: [{ on: 'repos', text: 'Every repo that is open in Delamain on this PC.' }],
      on: phone(AT_PC),
    },
    {
      id: 'connected',
      action: 'scans the code with the phone',
      trigger: '.remote-code',
      go: ({ phone: scan }) => scan(),
      settle: '.remote-stage[aria-label="Your phone is connected"]',
      clip: true,
      caption: 'The phone lights up, and light runs along the cable.',
      anchors: { stage: '.remote-stage', device: '.remote-device' },
      notes: [{ on: 'device', text: 'Each device that has Delamain open, by its name in Tailscale.' }],
      on: phone(AT_PC),
    },
    {
      id: 'command',
      action: 'finds Remote control in the command box',
      trigger: '#command',
      lands: 'dialog[open]',
      go: async ({ page: view, tap }) => {
        await tap('.activity a[href="#home"]');
        await view.locator('.home-repo').waitFor();
        await tap('#command');
        await view.keyboard.type('remote');
      },
      settle: '[data-id="view:remote"]',
      caption: 'The command box is another way in, from any view.',
      anchors: { command: '[data-id="view:remote"]' },
      notes: [{ on: 'command', text: 'Go to Remote control.' }],
    },
    {
      id: 'command-run',
      action: 'presses Go to Remote control',
      trigger: '[data-id="view:remote"]',
      go: ({ tap }) => tap('[data-id="view:remote"]'),
      settle: page('on'),
      caption: 'The same page.',
      on: {
        'web-mobile': { caption: 'On the phone: it is connected, both switches, who can get in, and a code for more.' },
      },
    },
    {
      id: 'transcripts',
      place: { id: 't-streams', name: 'Ticket: Transcripts', in: 'ticket' },
      action: 'opens a ticket, and the transcripts of its agents',
      trigger: '.activity a[href="#map"]',
      go: async ({ page: view, tap }) => {
        await tap('.activity a[href="#map"]');
        await tap(`${ROW} .ex-link`);
        await view.locator(OPEN).waitFor();
        await tap(card(TICKET));
        await view.locator(boxOf(TICKET)).waitFor();
        await tap(`${fold('streams')} > summary`);
      },
      settle: `${fold('streams')}[open] a`,
      caption: 'The box of a ticket is a sheet from the bottom, with all that the PC shows.',
      on: pc(IN_EDITOR),
    },
    {
      id: 'transcript',
      action: 'opens the transcript of the reviewer',
      trigger: `${fold('streams')} a`,
      go: ({ tap }) => tap(`${fold('streams')} a`),
      settle: VIEWER,
      caption: 'A file of the PC opens inside Delamain, since the phone has no editor for it.',
      anchors: { file: VIEWER },
      notes: [{ on: 'file', text: 'Of a big file the first part, and it says so.' }],
      on: pc(IN_EDITOR),
    },
    {
      id: 'changes',
      place: { id: 't-diff', name: 'Ticket: Changes', in: 'ticket' },
      action: 'closes it and opens Changes',
      trigger: `${VIEWER} button[aria-label="Close"]`,
      go: async (hands) => {
        await closeViewer(hands);
        await hands.tap(`${fold('changes')} > summary`);
      },
      settle: `${CHANGED} button:has-text("Open")`,
      caption: 'The files that the branch of the ticket changes.',
      anchors: { files: CHANGED },
      notes: [{ on: 'files', text: 'A press on the line unfolds the diff here. Open shows it on the whole screen.' }],
      on: pc(IN_EDITOR),
    },
    {
      id: 'changed-file',
      action: 'opens a changed file',
      trigger: `${CHANGED} button:has-text("Open")`,
      go: ({ tap }) => tap(`${CHANGED} button:has-text("Open")`),
      settle: `${VIEWER}[aria-label$="settings.js"]`,
      caption: 'The diff of the file on the whole screen, line by line.',
      anchors: { file: VIEWER },
      notes: [{ on: 'file', text: 'What the branch of the ticket changes in it.' }],
      on: pc(IN_EDITOR),
    },
    {
      id: 'agent',
      place: { id: 'agent-settings', name: 'Settings of an agent', in: 'agents' },
      action: 'goes to Agents and picks the coder',
      trigger: '.activity a[href="#agents"]',
      go: async (hands) => {
        await closeViewer(hands);
        await hands.tap('.activity a[href="#agents"]');
        await hands.tap(agent('coder'));
      },
      settle: `${AGENT_BOX} .ae-link`,
      caption: 'The settings of an agent work here as on the PC.',
      on: pc(IN_EDITOR),
    },
    {
      id: 'agent-file',
      action: 'presses Open file',
      trigger: `${AGENT_BOX} .ae-link`,
      go: ({ tap }) => tap(`${AGENT_BOX} .ae-link`),
      settle: VIEWER,
      caption: 'The instructions of the agent, the same way.',
      anchors: { file: VIEWER },
      notes: [{ on: 'file', text: 'The file on the PC, as it is now.' }],
      on: pc(IN_EDITOR),
    },
    {
      id: 'sheet',
      action: 'presses the Delamain mark',
      trigger: '#brand-open',
      lands: SHEET,
      go: async (hands) => {
        await closeViewer(hands);
        await hands.tap('.activity a[href="#home"]');
        await hands.page.locator('.home-repo').waitFor();
        await hands.tap('#brand-open');
      },
      settle: SHEET,
      clip: true,
      caption: 'Where you are: the repo, the branch, and what runs now.',
      anchors: { repo: `${SHEET} [data-id="repo"]`, now: '.here-now', remote: '.here-remote' },
      notes: [
        { on: 'now', text: 'What the status bar says on a PC.' },
        { on: 'remote', text: 'On, with the PC this phone is joined to.' },
      ],
      on: pc(ON_PHONE),
    },
    {
      id: 'repos',
      place: { id: 'repos', name: 'Repo menu', in: 'home' },
      action: 'presses the repo',
      trigger: `${SHEET} [data-id="repo"]`,
      go: ({ tap }) => tap(`${SHEET} [data-id="repo"]`),
      settle: `${MENU} .repo-row:has-text("recipes")`,
      caption: 'The repos of the PC. One that does not run is started there first.',
      anchors: { list: '#repo-menu .repo-list' },
      notes: [{ on: 'list', text: 'Each repo opens at its own address.' }],
      on: pc(ON_PHONE),
    },
    {
      id: 'switch',
      action: 'picks another repo',
      trigger: `${MENU} .repo-row:has-text("recipes")`,
      go: ({ tap }) => tap(`${MENU} .repo-row:has-text("recipes")`),
      settle: '.home-repo:has-text("recipes")',
      caption: 'The other repo, on the same phone. Nothing was typed.',
      anchors: { repo: '.home-repo' },
      notes: [{ on: 'repo', text: 'The Delamain of that repo, which runs on the PC too.' }],
      on: pc('Repos on the PC are walked in the story of Home.'),
    },
    {
      id: 'sheet-remote',
      action: 'presses Remote control in the sheet, from the other repo',
      trigger: '#brand-open',
      go: async ({ tap }) => {
        await tap('#brand-open');
        await tap('.here-remote');
      },
      settle: page('on'),
      caption: 'One switch for every repo of the PC. This phone is connected, and nobody else can get in.',
      anchors: { safe: '.remote-safe', more: '.remote-open' },
      notes: [{ on: 'more', text: 'The code for another phone or a tablet.' }],
      on: pc(ON_PHONE),
    },
    {
      id: 'off',
      action: 'turns off Remote control',
      trigger: '.remote-main',
      go: ({ tap }) => tap(SWITCH),
      settle: page('off'),
      caption: 'Off at once. The address is closed, and only this PC can open Delamain.',
      on: {
        'web-mobile': {
          settle: 'dialog.remote-ask[open]',
          caption: 'From the phone it asks first: it cannot be turned on again from here.',
          anchors: { ask: 'dialog.remote-ask' },
          notes: [{ on: 'ask', text: 'Only the PC can turn it on again. The runs go on.' }],
        },
      },
      anchors: { ask: '.remote-stage' },
    },
    {
      id: 'off-yes',
      action: 'presses Turn it off',
      trigger: '.remote-yes',
      go: ({ tap }) => tap('.remote-yes'),
      settle: '.remote-state:has-text("You can turn it on again at your PC.")',
      caption: 'The phone says goodbye, and the PC works on.',
      on: pc('At the PC it turns off at once, with no question.'),
    },
  ],
};
