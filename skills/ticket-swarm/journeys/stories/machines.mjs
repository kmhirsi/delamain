const row = (name) => `main .mc-row[data-machine="${name}"]`;
const ADD = 'main .mc-head button.primary';
const DEVICE = `${row('add')} .mc-device:has-text("anvil")`;
const CANCEL = `${row('anvil')} .mc-login button.ghost`;
const SIGN = `${row('anvil')} .mc-login button.primary`;
const TRY = `${row('nimbus')} button:has-text("Try now")`;
const ASK = `${row('kiln')} .mc-more button.ag`;
const REMOVE = `${row('kiln')} .mc-more button.ghost`;

export default {
  id: 'machines',
  order: 17,
  category: 'repo',
  story: 'Run the tests on other computers',
  about:
    'The owner sees which computer runs which tests, adds one from Tailscale, and reads why another one cannot join yet.',
  scene: 'machines',
  start: 'machines',
  steps: [
    {
      id: 'rows',
      action: 'The owner opens Machines',
      settle: row('atlas'),
      caption: 'One row for each computer that runs tests: the last hour, and what runs now.',
      anchors: {
        busy: 'main .mc-head p',
        atlas: `${row('atlas')} .mc-who`,
        strip: `${row('atlas')} .mc-strip >> nth=0`,
        now: `${row('atlas')} .mc-now >> nth=0`,
        down: TRY,
        home: row('home'),
      },
      notes: [
        { on: 'busy', text: 'How many gates run, of those that can run at once. What waits shows beside it.' },
        { on: 'atlas', text: 'The fastest computer. A test run goes to the fastest one that is free.' },
        { on: 'strip', text: 'One bar per test run: green passed, red failed.' },
        { on: 'now', text: 'The gate that runs now, and the time left.' },
        { on: 'down', text: 'This computer is off. Its test run moved to another one.' },
        { on: 'home', text: 'This PC runs the tests only when no other computer answers.' },
      ],
    },
    {
      id: 'try',
      action: 'presses Try now',
      trigger: TRY,
      go: ({ tap }) => tap(TRY),
      settle: TRY,
      clip: true,
      caption: 'Delamain knocks again. The computer is still off, so nothing changes.',
    },
    {
      id: 'devices',
      place: { id: 'add-machine', name: 'Add a machine', in: 'machines' },
      action: 'presses Add a machine',
      trigger: ADD,
      lands: row('add'),
      go: ({ tap }) => tap(ADD),
      settle: DEVICE,
      clip: true,
      caption: 'The computers of the owner on Tailscale. One press picks one.',
      anchors: { device: DEVICE, other: `${row('add')} form` },
      notes: [
        { on: 'device', text: 'A computer that is on. One that is off says so.' },
        { on: 'other', text: 'A computer that is not in the list, by its address.' },
      ],
    },
    {
      id: 'setup',
      action: 'picks anvil',
      trigger: DEVICE,
      lands: row('anvil'),
      go: ({ tap }) => tap(DEVICE),
      settle: `${row('anvil')} .mc-cmd`,
      clip: true,
      caption: 'Two ways to set anvil up: Delamain signs in over SSH, or the owner runs one command there.',
      anchors: { sign: SIGN, command: `${row('anvil')} .mc-cmd`, cancel: CANCEL },
      notes: [
        { on: 'sign', text: 'Signs in with the SSH login of the owner, for the setup only.' },
        {
          on: 'command',
          text: 'Tailscale sent the setup file. It starts a container that sees nothing of the computer around it.',
        },
        { on: 'cancel', text: 'Forgets the computer again.' },
      ],
    },
    {
      id: 'sign-in',
      action: 'presses Set it up',
      trigger: SIGN,
      go: ({ tap }) => tap(SIGN),
      settle: `${row('anvil')} .mc-login button:has-text("Try again")`,
      clip: true,
      caption: 'Anvil takes no SSH login. The row says how to turn it on, and keeps the other way open.',
    },
    {
      id: 'cancel',
      action: 'presses Cancel',
      trigger: CANCEL,
      go: ({ tap }) => tap(CANCEL),
      settle: row('kiln'),
      clip: true,
      caption: 'The row is gone.',
      anchors: { why: `${row('kiln')} .mc-more p`, files: `${row('kiln')} .mc-lines`, ask: ASK, remove: REMOVE },
      notes: [
        { on: 'why', text: 'Why kiln cannot join: some tests fail there.' },
        { on: 'files', text: 'The test files that fail there, also when they run alone.' },
        { on: 'ask', text: 'Opens a new Delamain chat with the failure in the prompt.' },
        { on: 'remove', text: 'Asks for a second press.' },
      ],
    },
    {
      id: 'ask',
      action: 'presses Ask Delamain about it',
      trigger: ASK,
      go: ({ tap }) => tap(ASK),
      settle: '.talk-input',
      clip: true,
      caption: 'A new Delamain chat, with what failed in the prompt. Nothing is sent until Enter.',
    },
  ],
};
