import { planWords } from '../../shell/plan-feed.mjs';
import { briefOf, briefWords, contextLines } from './home-status.mjs';

export function homeContext(model, { name, drafts = 0, plans = [] } = {}) {
  const extra = { drafts };
  const lines = contextLines(model, extra);
  const said = briefOf(model, extra);
  return {
    title: `Home: ${name}`,
    items: [
      ...(said
        ? [
            {
              id: 'brief',
              icon: 'need',
              label: 'The sentence on top',
              detail: 'What to do next',
              lines: [briefWords(said)],
            },
          ]
        : []),
      ...(plans.length > 0
        ? [
            {
              id: 'plans',
              icon: 'planned',
              label: 'The features in planning',
              detail: `${plans.length} ${plans.length === 1 ? 'plan' : 'plans'}`,
              lines: plans.map(planWords),
            },
          ]
        : []),
      { id: 'status', icon: 'gauge', label: 'The status of each view', detail: `${lines.length} views`, lines },
    ],
  };
}
