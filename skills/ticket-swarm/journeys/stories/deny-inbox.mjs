// The same refusal from the Inbox page (`../demo.mjs`, scene `asks`). The shape of a step is in `idea-to-merge.mjs`.
const deny = '[data-answer="B"]';
const notify = 'button:has-text("Allow desktop notifications")';

export default {
  id: 'deny-inbox',
  order: 41,
  category: 'answer',
  story: 'Refuse a permission in the Inbox',
  about: 'An agent asks for a permission. The owner opens the Inbox and refuses it there.',
  scene: 'asks',
  start: 'inbox',
  steps: [
    {
      id: 'item',
      action: 'opens the Inbox',
      settle: deny,
      clip: true,
      caption: 'The item has its answers, each with a key.',
      anchors: { deny },
      notes: [{ on: 'deny', text: 'B refuses the command.' }],
    },
    {
      id: 'notify',
      action: 'presses Allow desktop notifications',
      trigger: notify,
      go: ({ tap }) => tap(notify),
      clip: true,
      caption:
        'The browser is asked for the permission. This headless browser shows no prompt and the button stays, so the page looks the same.',
      anchors: { deny },
      notes: [
        {
          on: 'deny',
          text: 'A real browser asks the owner. Once granted, the button goes and each new item shows a notification.',
        },
      ],
    },
    {
      id: 'refused',
      action: 'presses Deny',
      trigger: deny,
      go: async ({ press, scene }) => {
        await press(deny);
        await scene('review');
      },
      clip: true,
      caption: 'The Inbox is empty and the agent goes on without the command.',
      anchors: { view: 'main' },
      notes: [{ on: 'view', text: 'Nothing waits.' }],
    },
  ],
};
