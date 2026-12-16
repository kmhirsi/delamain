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

export const TICKET_MODELS = RUBRIC.map(([model]) => model);
