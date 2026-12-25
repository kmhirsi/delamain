const row = (key, says) => ({ key, says });
const mark = (id, says) => ({ key: `mark-${id}`, mark: id, says });

const ISSUES = {
  title: 'Icons of a part',
  rows: [
    mark('ban', 'Imports that a rule forbids. Point at it to see each one'),
    mark('no-face', 'No interface, and other parts reach in'),
    mark('stray', 'Files that no area of the map holds'),
    mark('asset', 'Assets: they ship, and the part above uses them most'),
    mark('by-hand', 'Assets that no code names: a person or an agent starts them'),
  ],
};
const EDGE = {
  title: 'The bar beside a part',
  rows: [
    row('bar', 'The share of its uses that go through the interface'),
    row('bar-around', 'The share that go past it, into a file behind it'),
    row('bar-none', 'It has no interface'),
  ],
};
const FILES = {
  title: 'Files, each as large as its lines',
  rows: [
    row('file-big', 'A code file over 800 lines'),
    row('file-face', 'A file of the interface'),
    row('file-around', 'A file that other parts use past the interface'),
  ],
};
const WIRES = {
  title: 'Lines, when you point at something',
  rows: [
    row('wire', 'Through the interface'),
    row('wire-around', 'Past the interface'),
    row('wire-soft', 'Into a part that has no interface'),
    row('wire-forbidden', 'Not allowed'),
    row('wire-data', 'Read as text, not run'),
    row('wire-out', 'To a system outside the repo'),
  ],
};
const OUTSIDE = {
  title: 'Systems outside',
  rows: [
    row('op', 'An operation the code runs on it'),
    row('op-hard', 'An operation that is hard to undo'),
    row('wire-soft', 'The code runs it and the map doc does not name it'),
    mark('door', 'One part is the door to it'),
    mark('no-door', 'Three parts or more reach it, and none is its door'),
    mark('hard', 'The code does there what is hard to undo'),
    mark('brings', 'It brings in what the repo does not write'),
  ],
};
const PINS = {
  title: 'Numbers, with the list open',
  rows: [row('pin-red', 'An error to look at'), row('pin-amber', 'A warning'), row('pin-blue', 'A note')],
};

const LEGENDS = {
  structure: [ISSUES, EDGE, FILES, WIRES, OUTSIDE, PINS],
  stories: [
    {
      title: 'The path of a story',
      rows: [
        row('path', 'A step through a clear contract'),
        row('path-unclear', 'A step where the contract is not clear'),
        row('step', 'The file of a step, in its order'),
      ],
    },
    OUTSIDE,
  ],
  quality: [
    {
      title: 'Files, by their grade',
      rows: [
        row('tint-green', 'Healthy: grade A or B'),
        row('tint-amber', 'Some debt: grade C'),
        row('tint-red', 'Needs work: grade D or under'),
        row('tint-none', 'Not measured'),
      ],
    },
    PINS,
  ],
  security: [OUTSIDE, PINS, WIRES],
  contract: [
    {
      title: 'What was agreed',
      rows: [
        row('agreed-new', '+ A new file, in the area where it will be'),
        row('agreed-edit', '~ A file or an interface that changes'),
        row('agreed-remove', '− A file that goes'),
      ],
    },
    {
      title: 'When it is built',
      rows: [
        row('agreed-respected', '✓ Built as agreed'),
        row('agreed-off', '! Not as agreed, or not agreed at all'),
        row('agreed-missing', '✕ Agreed, but not there'),
      ],
    },
  ],
  changes: [
    {
      title: 'Files, each as large as its lines',
      rows: [
        row('change-added', 'The share of its lines that are new'),
        row('change-removed', 'Lines taken out, against what it had'),
        row('change-none', 'Not touched'),
        mark('ban', 'New imports that a rule forbids'),
      ],
    },
  ],
};

export function legendOf(lens) {
  return LEGENDS[lens ?? 'structure'] ?? LEGENDS.structure;
}
