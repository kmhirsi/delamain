import { agentButton } from '../../shell/agent-button.mjs';
import { askDelamain } from './codebase-threat-prompt.mjs';

export function designAsk(place) {
  const about = place
    ? `the design of ${place.area ? `${place.area} in ${place.part}` : place.part}, as the code is now`
    : 'the design of what this branch changes';
  const start = place
    ? 'Read its files from the map doc (docs/MAP.md), and what uses them.'
    : 'Diff it against the default branch. When there is no difference, take the last five merges instead, and say so.';
  return {
    text: `Review ${about}.`,
    brief: [
      'Follow the design-notes skill to the end.',
      start,
      'Before you hand in a note, try to prove it wrong in the code. Leave out the ones that are false, and no others.',
      'Hand the notes in with "report_design_notes". Change no code.',
    ].join('\n'),
  };
}

export function designButton(place) {
  const ask = designAsk(place);
  return agentButton('Review the design', ask, (one) => askDelamain(one, { cheap: true }), {
    props: { 'data-act': 'review-design' },
  });
}
