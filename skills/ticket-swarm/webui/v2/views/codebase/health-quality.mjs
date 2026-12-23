const SKILL = 'improve-codebase-architecture';
const IDEA_MAX = 8000;
const SORT = [
  'Each architecture finding has its id in brackets. Go through them with me: fix it, or accept it as an exception.',
  'Record what I accept with the accept_findings tool of Delamain, or with: npx @kmhirsi/delamain findings accept <id> --reason "<why>".',
  'Accept nothing without my yes. The findings tool, or npx @kmhirsi/delamain findings, gives each finding in full.',
];

export function seedIdea({ file, issues, skill, ask } = {}) {
  if (!file) {
    return null;
  }
  const list = String(issues ?? '')
    .split('\n')
    .filter(Boolean)
    .map((issue) => `- ${issue}`);
  const sort = list.some((line) => line.startsWith('- [')) ? SORT : [];
  const start = ask ?? `Use the ${skill ?? SKILL} skill to plan a fix for ${file}.`;
  const text = [start, ...sort, 'Issues:', ...list].join('\n');
  return text.slice(0, IDEA_MAX);
}
