// The seed of Plan a fix: the idea that the Codebase panel shows and the Plan view fills in from its route.
const SKILL = 'improve-codebase-architecture';
/** The longest idea that a plan session takes. */
const IDEA_MAX = 8000;

/** The idea of a plan session from the seed in the query of the route; null with no seed. */
export function seedIdea({ file, issues, skill } = {}) {
  if (!file) {
    return null;
  }
  const list = String(issues ?? '')
    .split('\n')
    .filter(Boolean)
    .map((issue) => `- ${issue}`);
  const text = [`Use the ${skill ?? SKILL} skill to plan a fix for ${file}.`, 'Issues:', ...list].join('\n');
  return text.slice(0, IDEA_MAX);
}
