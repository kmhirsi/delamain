// The planned-model rubric (the `update-gh-board` skill): the page shows it beside the quick ticket, and the plan
// session gets it in its prompt.
export const RUBRIC = [
  ['Tier 1', 'One module, logic or wiring. A test seam exists. Each acceptance item is a unit-test assertion.'],
  [
    'Tier 2',
    'Visual layout. Work across process, thread or service boundaries. Persistence or format changes. A new seam.',
  ],
  [
    'Tier 3',
    'An interface many modules share. The expand step of a wide refactor. An open design choice. Performance.',
  ],
  ['Human', 'Needs human sign-off, taste, credentials or a decision of the user. Never swarmed.'],
];

/** The planned models of a ticket. */
export const TICKET_MODELS = RUBRIC.map(([model]) => model);
