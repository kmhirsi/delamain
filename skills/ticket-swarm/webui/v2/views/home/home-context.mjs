import { briefOf, briefWords, contextLines } from './home-status.mjs';

export function homeContext(model, { name, drafts = 0 } = {}) {
  const extra = { drafts };
  const lines = contextLines(model, extra);
  return {
    title: `Home: ${name}`,
    items: [
      {
        id: 'brief',
        icon: 'need',
        label: 'The sentence on top',
        detail: 'What to do next',
        lines: [briefWords(briefOf(model, extra))],
      },
      { id: 'status', icon: 'gauge', label: 'The status of each view', detail: `${lines.length} views`, lines },
    ],
  };
}
