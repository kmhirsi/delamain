const SKILL = 'improve-codebase-architecture';
const IDEA_MAX = 8000;

export function seedIdea({ file, issues, skill, ask } = {}) {
  if (!file) {
    return null;
  }
  const list = String(issues ?? '')
    .split('\n')
    .filter(Boolean)
    .map((issue) => `- ${issue}`);
  const text = [ask ?? `Use the ${skill ?? SKILL} skill to plan a fix for ${file}.`, 'Issues:', ...list].join('\n');
  return text.slice(0, IDEA_MAX);
}
