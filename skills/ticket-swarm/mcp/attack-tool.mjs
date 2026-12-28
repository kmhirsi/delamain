import { ATTACK_TOOL } from '../attacks/ask.mjs';
import { readAttack } from '../attacks/record.mjs';
import { diskTree } from '../health/architecture/threat-tree.mjs';

export { ATTACK_TOOL };

const said = (description) => ({ type: 'string', description });

export const ATTACK_SPEC = {
  name: ATTACK_TOOL,
  description:
    'Hand in an attack on the guard of one threat: a program that searches for an input that gets past it. Delamain runs it on a copy of the project and shows the result on the threat. Use it only when the owner asked to attack a guard.',
  inputSchema: {
    type: 'object',
    required: ['threat', 'attack', 'rule', 'varies', 'misses'],
    properties: {
      threat: said('The id of the threat, as the prompt gives it.'),
      attack: said('The whole file.'),
      rule: said('The rule in one plain sentence that the owner can say yes or no to, with no code words.'),
      varies: said('What the attack changes from try to try, in one plain sentence.'),
      misses: said('What this attack cannot show, in one plain sentence.'),
      programs: {
        type: 'boolean',
        description:
          'true only when the guard cannot be tried without starting another program. The owner is asked first.',
      },
    },
  },
};

export function runReported(args, root) {
  const read = readAttack(args, diskTree(root));
  if (!read.ok) {
    return { isError: true, text: read.error };
  }
  const next = read.programs
    ? 'The owner is asked first, because it starts other programs.'
    : 'Delamain runs it now on a copy, and shows the result on the threat.';
  return {
    isError: false,
    text: `${next} You do not see the result. Say in one sentence what you expect, then stop.`,
  };
}
