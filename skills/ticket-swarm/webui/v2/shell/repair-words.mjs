const NOUNS = {
  who: 'who sees it',
  health: 'the agents',
  map: 'the map',
  stories: 'the stories',
  ui: 'the look',
  rules: 'the rules',
  board: 'the board',
};
const MANY = new Set(['health', 'stories', 'rules']);

const wrongParts = (repair) => (repair?.parts ?? []).filter((part) => !part.ok);

export function repairWords(repair) {
  const wrong = wrongParts(repair);
  const names = wrong.map(({ id }) => NOUNS[id]);
  const last = names.pop();
  const all = names.length > 0 ? `${names.join(', ')} and ${last}` : last;
  const verb = wrong.length > 1 || MANY.has(wrong[0].id) ? 'need' : 'needs';
  return `${all.slice(0, 1).toUpperCase()}${all.slice(1)} ${verb} a repair.`;
}
