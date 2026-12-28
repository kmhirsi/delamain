import { REPEATS, checkNotes } from '../health/architecture/design-notes.mjs';
import { diskTree } from '../health/architecture/threat-tree.mjs';

export const NOTES = 'report_design_notes';

const said = (description) => ({ type: 'string', description });

export const NOTES_SPEC = {
  name: NOTES,
  description:
    'Hand in design notes: what will hurt the next person who changes this code. They show in the findings of the Architecture view, as advice. Use it only when the owner asked for a design review.',
  inputSchema: {
    type: 'object',
    required: ['notes'],
    properties: {
      notes: {
        type: 'array',
        description:
          'Every true note, the small ones too, the one that costs the next change most first. Empty when there is none.',
        items: {
          type: 'object',
          required: ['title', 'cost', 'fix', 'smell', 'places'],
          properties: {
            title: said('What is untidy, in one short plain sentence, with no code names.'),
            cost: said('What goes wrong at the next change, in one plain sentence that names that change.'),
            fix: said('The smallest cure, in one sentence for the programmer.'),
            smell: said(`The row of the table of the skill. These need two places or more: ${REPEATS.join('; ')}.`),
            places: {
              type: 'array',
              description: 'Every place that proves it.',
              items: {
                type: 'object',
                required: ['path', 'line', 'quote'],
                properties: {
                  path: said('The file, from the root of the repo, with forward slashes.'),
                  line: { type: 'integer' },
                  quote: said('The exact text of that line.'),
                },
              },
            },
          },
        },
      },
    },
  },
};

export function runNotes(args, root) {
  if (!Array.isArray(args?.notes)) {
    return { isError: true, text: 'Give "notes" as a list. An empty list is a good answer.' };
  }
  const { notes, dropped } = checkNotes(args.notes, diskTree(root));
  return {
    isError: false,
    text: [
      notes.length > 0
        ? `The owner sees ${notes.length} of them in the findings of the Architecture view.`
        : 'The owner sees that there is nothing to note.',
      ...(dropped.length > 0
        ? [
            `Left out: ${dropped.map((one) => `"${one.title}" (${one.why})`).join('; ')}.`,
            'If one is real, call this tool again with that note and the exact lines.',
          ]
        : []),
      'Say in one or two sentences what matters most, then stop. Change no code.',
    ].join(' '),
  };
}
