// The legend of the map of the Codebase view (SPEC 5.10): what each colour, line and mark says in the lens that is on.
// Pure: no DOM; `views/codebase.mjs` draws the rows.

const row = (key, says) => ({ key, says });
const mark = (id, says) => ({ key: `mark-${id}`, mark: id, says });

const STATE = {
  title: 'State of a part',
  rows: [
    row('state-good', 'Green edge and ✓: clear contracts'),
    row('state-warn', 'Amber edge and ⚠: something to check'),
    row('state-bad', 'Red edge and ✕: it breaks a rule'),
  ],
};
const WIRES = {
  title: 'Uses between parts',
  rows: [
    row('wire', 'Through the interface'),
    row('wire-around', 'Around the interface, into a file behind it'),
    row('wire-soft', 'Into a part that has no interface'),
    row('wire-forbidden', 'Against a rule of the map'),
    row('wire-out', 'To a system outside the repo'),
    row('wire-data', 'To data that the code names'),
  ],
};
const FILES = {
  title: 'Files',
  rows: [
    row('file-face', 'A file of the interface'),
    row('file-around', 'A file that is reached around the interface'),
    row('file-data', 'Read and not run: a doc, a config, a picture'),
    row('file-lang', 'Tinted: in another language than most of the repo'),
  ],
};
const OUTSIDE = {
  title: 'Systems outside',
  rows: [
    row('state-good', 'Green edge: it says its role, why it is there and what the code does on it'),
    row('state-warn', 'Amber edge: no clear contract, so it is not known why it is there'),
    row('wire-out', 'A pin: an operation the code runs on it, with a wire from each part that runs it'),
    row('state-bad', 'A red pin: an operation that is hard to undo'),
    row('wire-soft', 'A dashed amber pin: the code runs it and the map doc does not name it'),
    mark('door', 'One part is the door to it'),
    mark('no-door', 'Three parts or more reach it, and none is its door'),
    mark('hard', 'The code does there what is hard to undo'),
    mark('brings', 'It brings in what the repo does not write'),
  ],
};
const PINS = {
  title: 'Pins',
  rows: [row('pin-red', 'An error to look at'), row('pin-amber', 'A warning'), row('pin-blue', 'A note')],
};

const LEGENDS = {
  structure: [STATE, WIRES, FILES, OUTSIDE, PINS],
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
    {
      title: 'State of a part',
      rows: [row('state-good', 'Green edge and ✓: healthy'), row('state-warn', 'Amber edge and ⚠: debt builds up')],
    },
    PINS,
  ],
  security: [OUTSIDE, PINS, WIRES],
};

/**
 * The sections of the legend of a lens, each a title with its rows; a row has the `key` of its sample and what it
 * says, and `mark` when its sample is a risk mark.
 * @param {'stories' | 'quality' | 'security' | null} lens null for Structure
 * @returns {Array<{ title: string, rows: Array<{ key: string, says: string, mark?: string }> }>}
 */
export function legendOf(lens) {
  return LEGENDS[lens ?? 'structure'] ?? LEGENDS.structure;
}
