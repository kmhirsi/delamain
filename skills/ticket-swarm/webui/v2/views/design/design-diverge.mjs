import { plural } from './design-fresh.mjs';

const SHOWN = 6;
const LINES = 24;
const KIND_WORDS = {
  missing: 'not in the page',
  hidden: 'hidden',
  blocked: 'covered or disabled',
};

const whatOf = (one) => one.label ?? one.selector ?? 'the control';

export function divergencesOf(map) {
  const found = new Map();
  for (const story of map?.stories ?? []) {
    const behind = (id) => story.steps.filter((step) => step.state === 'unreached' && step.behind === id).length;
    for (const step of story.steps.filter((one) => one.state === 'diverged' && one.diverged)) {
      const key = `${step.diverged.kind}|${whatOf(step.diverged)}`;
      const there = found.get(key);
      if (there) {
        there.also.push(story.id);
        there.behind += behind(step.id);
        continue;
      }
      found.set(key, {
        key,
        story: story.id,
        name: story.story,
        step: step.id,
        action: step.action,
        why: step.why,
        behind: behind(step.id),
        also: [],
        ...step.diverged,
      });
    }
  }
  return [...found.values()];
}

export function divergeWords(found, target) {
  return {
    count: found.length,
    title: `${target} cannot do ${plural(found.length, 'thing')} that the first screen can.`,
    lines: found.slice(0, SHOWN).map((one) => ({
      name: one.name,
      line: `${one.action}: ${KIND_WORDS[one.kind] ?? one.kind}${one.behind > 0 ? `, and ${plural(one.behind, 'step')} behind it` : ''}.`,
    })),
    more: Math.max(0, found.length - SHOWN),
  };
}

export function divergeLine(one) {
  const where = one.selector ? ` (${one.selector})` : '';
  const behind = one.behind > 0 ? ` ${plural(one.behind, 'later step')} cannot be walked because of it.` : '';
  const also = one.also.length > 0 ? ` The same in ${one.also.length} more stories.` : '';
  return `${one.name}, "${one.action}": ${one.why ?? KIND_WORDS[one.kind]}${where}${behind}${also}`;
}

export function divergeSeed(found, { target, first }) {
  const lines = found.slice(0, LINES).map(divergeLine);
  if (found.length > LINES) {
    lines.push(`and ${found.length - LINES} more in the Design view on ${target}`);
  }
  return {
    file: `what ${target} cannot reach`,
    ask: [
      `Make what ${target} cannot reach reachable, or record why it cannot.`,
      `The Design walk found steps that ${first} walks and ${target} does not. For each one below, find why. Then either change the app so the step can be done on ${target} (make the control usable, or give ${target} its own way to the same result), or, if ${target} cannot do it by its nature (a keyboard shortcut on a phone), say so with the reason and mark the step in its story as not on ${target}. Do not hide a gap by skipping the step. Walk the stories again on ${target} when done.`,
    ].join(' '),
    issues: lines.join('\n'),
  };
}

export const planHref = (seed) => `#plan?${new URLSearchParams(seed)}`;
