export const INPUT = '.talk-input:visible';
export const OPEN = '.talk-draft[data-state="open"]';
export const ACCEPTED = '.talk-draft[data-state="accepted"]';
export const LINE = '.talk-draft-line';

const REST = 1800;

export const chat = {
  id: 'chat',
  action: 'clicks the orb of the agent',
  trigger: '.pet-orb',
  lands: INPUT,
  go: ({ tap }) => tap('.pet-orb'),
  settle: INPUT,
  caption: 'The chat opens over the view. The agent sees what the view shows.',
};

const CARD_NOTE = { on: 'card', text: 'The draft, with the lines of the file. On a phone it is read in the chat.' };
const IN_CHAT = { 'web-mobile': { settle: OPEN, anchors: { card: OPEN }, notes: [CARD_NOTE] } };

export const inChat = (act, more) => {
  const button = `${OPEN} [data-draft="${act}"]`;
  return {
    'web-mobile': {
      action: `taps ${act === 'accept' ? 'Accept' : 'Discard'} in the chat`,
      trigger: button,
      go: ({ tap }) => tap(button),
      ...more,
    },
  };
};

export const asks = (id, words, { settle, caption, anchors = {}, notes = [], action, on = IN_CHAT }) => ({
  id,
  action: action ?? `asks: “${words}”`,
  trigger: INPUT,
  go: async ({ page, tap, type }) => {
    await tap(INPUT);
    await type(INPUT, words);
    await page.keyboard.press('Enter');
  },
  settle,
  rest: REST,
  clip: true,
  caption,
  anchors: { card: OPEN, ...anchors },
  notes,
  on,
});

const CHAT_COMMIT = `${ACCEPTED} [data-draft="commit"]`;

export const commits = (file, button = CHAT_COMMIT, action = 'presses Commit now') => ({
  id: 'commit',
  action,
  trigger: button,
  go: ({ tap }) => tap(button),
  on: { 'web-mobile': { action: 'taps Commit now', trigger: CHAT_COMMIT, go: ({ tap }) => tap(CHAT_COMMIT) } },
  settle: `${LINE}:has-text("Committed")`,
  rest: REST,
  caption: `The commit is made on the checked-out branch, with the message the box showed: Update ${file}.`,
  anchors: { done: `${LINE}:has-text("Committed")` },
  notes: [{ on: 'done', text: 'The message, the commit and the branch. Nothing is pushed.' }],
});
