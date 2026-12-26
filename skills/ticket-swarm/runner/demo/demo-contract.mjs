import path from 'node:path';
import { readJson } from '../files.mjs';

const list = (value) => (Array.isArray(value) ? value : []);

const oneLine = (text) =>
  String(text ?? '')
    .replaceAll(/\s+/gu, ' ')
    .trim();

export const contractFolder = (parent) => `docs/mockups/p${parent}`;

function itemsOf(impact, checks) {
  const own = impact ?? {};
  const places = list(own.places).map((one) => ({ key: `place:${one.id}`, note: one.note }));
  const ways = list(own.ways).map((one) => ({ key: `way:${one.from}>${one.to}`, note: one.note ?? one.label }));
  const stories = list(own.story?.stories).map((one) => ({ key: `story:${one.name}`, note: one.note }));
  const screens = list(checks?.screens).map((one) => ({
    key: `screen:${one.id}`,
    note: one.note ?? one.title,
    png: one.png ?? `${one.id}.png`,
  }));
  return [...places, ...ways, ...stories, ...screens].map(({ note, ...one }) =>
    Object.assign(one, { note: oneLine(note) }),
  );
}

export function readContract(clone, parent) {
  const folder = path.join(clone, ...contractFolder(parent).split('/'));
  const impact = readJson(path.join(folder, 'impact.json'));
  const checks = readJson(path.join(folder, 'checks.json'));
  const items = itemsOf(impact, checks);
  if (!impact && !checks) {
    return null;
  }
  const story = oneLine(impact?.story?.text);
  const same = impact?.shows === 'same';
  return items.length === 0 && !story && !same ? null : { folder, story, items, ...(same ? { same } : {}) };
}

export function contractLines(contract) {
  if (!contract) {
    return [];
  }
  const lines = ['', '## The contract the owner signed', ''];
  if (contract.story) {
    lines.push(`User story: ${contract.story}`, '');
  }
  if (contract.same) {
    lines.push(
      'Nothing changes on screen: every screen stays as it is. Walk the parts that the change touches before and after it,',
      'and report any difference a person can see as a gap.',
      '',
    );
  }
  if (contract.items.length === 0) {
    return lines;
  }
  lines.push('Cover each key below with a scenario and report it in the `contract` list of proof.json.', '');
  for (const { key, note, png } of contract.items) {
    const where = png ? ` (mockup: ${path.join(contract.folder, png)})` : '';
    lines.push(`- \`${key}\`${note ? `: ${note}` : ''}${where}`);
  }
  return lines;
}
