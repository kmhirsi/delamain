export const READ_VIEW = 'read_contract';
export const CHANGE = 'propose_change';
export const DRAW = 'draw_screen';

export const VIEWS = ['ui', 'story', 'code'];

export const LISTS = {
  ui: { components: 'name', screens: 'id', decisions: 'id' },
  story: { stories: 'name', places: 'id', ways: 'way' },
  code: { files: 'path', interfaces: 'name', deps: 'name', assets: 'path' },
};

export const toolsOf = (lens) => (lens === 'ui' ? [READ_VIEW, CHANGE, DRAW] : [READ_VIEW, CHANGE]);

const TITLE_MAX = 120;
const NOTE = { type: 'object', additionalProperties: true };

const listsFor = (lens, items) =>
  Object.fromEntries(Object.keys(LISTS[lens]).map((name) => [name, { type: 'array', items }]));

const changeSpec = (lens) => ({
  name: CHANGE,
  description:
    'Offer the owner one change to your view of the contract. Nothing changes until they accept it. Give only what ' +
    'changes, never the whole view: every item you leave out stays as it is.',
  inputSchema: {
    type: 'object',
    required: ['title'],
    properties: {
      title: { type: 'string', description: `What changes, in one line of at most ${TITLE_MAX} characters.` },
      set: {
        type: 'object',
        description: 'Items to add, or to put in the place of the item with the same key, each whole.',
        properties: {
          ...listsFor(lens, NOTE),
          ...(lens === 'story' ? { text: { type: 'string', description: 'The user story, whole.' } } : {}),
        },
      },
      drop: {
        type: 'object',
        description: `Items to take out of the contract, by key: ${Object.entries(LISTS[lens])
          .map(([name, key]) => `${name} by ${key === 'way' ? '"from > to"' : key}`)
          .join(', ')}.`,
        properties: listsFor(lens, { type: 'string' }),
      },
    },
  },
});

const readSpec = {
  name: READ_VIEW,
  description: 'Read one view of the contract as it is now: every item, whether it checks, and what is approved.',
  inputSchema: {
    type: 'object',
    required: ['view'],
    properties: { view: { enum: VIEWS, description: 'ui (UI), story (UX) or code (Architecture).' } },
  },
};

const drawSpec = {
  name: DRAW,
  description:
    'Have the designer draw a new version of one screen. The versions before it stay, and the owner approves the one ' +
    'to build. It starts at once and goes on after your answer.',
  inputSchema: {
    type: 'object',
    required: ['screen', 'ask'],
    properties: {
      screen: { type: 'string', description: 'The id of a screen of the plan, or a new id with "title".' },
      ask: { type: 'string', description: 'What to draw or to change, in full: the designer reads only this.' },
      from: { type: 'number', description: 'The version to start from. Leave it out for the latest one.' },
      title: { type: 'string', description: 'The name of a screen the plan does not have yet.' },
    },
  },
};

export const specsOf = (lens) => [readSpec, changeSpec(lens), ...(lens === 'ui' ? [drawSpec] : [])];
