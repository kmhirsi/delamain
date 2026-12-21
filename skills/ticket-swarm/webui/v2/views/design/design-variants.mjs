import { andList, dayOf, plural } from './design-fresh.mjs';

export const VARIANT_NAMES = {
  'web-pc-dark': 'PC dark',
  'web-pc-light': 'PC light',
  'web-mobile-dark': 'Mobile dark',
  'web-mobile-light': 'Mobile light',
};

const NAMED = 3;
const WHY_MAX = 160;

const named = (keys) => andList(keys.map((key) => VARIANT_NAMES[key] ?? key));

export const gapsOf = (status) => status?.variants?.gaps ?? [];

export const gapOf = (status, id) => gapsOf(status).find((one) => one.story === id) ?? null;

export const redoOf = (status) =>
  gapsOf(status)
    .filter((one) => one.fix)
    .map((one) => one.story);

export const askedOf = (status) => gapsOf(status).filter((one) => one.ask);

export const variantsKey = (status) => JSON.stringify(gapsOf(status));

export function behindOf(status) {
  const behind = new Map();
  for (const gap of gapsOf(status).filter((one) => one.fix)) {
    for (const key of [...gap.missing, ...gap.runs.slice(1).flatMap((run) => run.variants)]) {
      behind.set(key, (behind.get(key) ?? 0) + 1);
    }
  }
  return behind;
}

export const whyOf = (why) =>
  String(why ?? '')
    .split(' | ')[0]
    .slice(0, WHY_MAX);

export function gapLine(gap) {
  const parts = [];
  if (gap.missing.length > 0) {
    parts.push(`missing in ${named(gap.missing)}`);
  }
  if (gap.runs.length > 1) {
    parts.push(gap.runs.map((run) => `${named(run.variants)} from ${dayOf(run.at)}`).join(', '));
  }
  for (const one of gap.failed.filter((step) => !step.retried)) {
    parts.push(`step ${one.step} failed in ${named(one.variants)}`);
  }
  return parts.join(' · ');
}

export function askLine(gap) {
  const parts = gap.failed
    .filter((one) => one.retried)
    .map((one) => `step ${one.step} fails in ${named(one.variants)} even on a second try: ${whyOf(one.why)}`);
  for (const one of gap.paths) {
    parts.push(
      one.sequences.map((sequence) => `${named(sequence.variants)}: ${sequence.places.join(' › ')}`).join(' / '),
    );
  }
  return parts.join(' · ');
}

export const pathLine = askLine;

export function askPrompt(gaps) {
  const lines = gaps
    .slice(0, NAMED)
    .map((gap) => `- "${gap.name}" (skills/ticket-swarm/journeys/stories/${gap.story}.mjs): ${askLine(gap)}`);
  return [
    'The Design view cannot walk these stories as the capture writes them:',
    ...lines,
    'For each, find out whether the story or the app is at fault, fix it, and walk the story again with the capture to check that every step is walked.',
  ].join('\n');
}

export function variantsWords(status) {
  const fixes = gapsOf(status).filter((one) => one.fix);
  const asked = askedOf(status);
  return {
    count: fixes.length,
    title:
      fixes.length > 0
        ? `${plural(fixes.length, 'story', 'stories')} ${fixes.length === 1 ? 'was' : 'were'} not captured the same way in every variant.`
        : `${plural(asked.length, 'story', 'stories')} cannot be walked as written.`,
    lines: fixes.slice(0, NAMED).map((one) => ({ name: one.name, line: gapLine(one) })),
    more: Math.max(0, fixes.length - NAMED),
    asked: asked.length,
    asks: asked.slice(0, NAMED).map((one) => ({ name: one.name, line: askLine(one) })),
    askMore: Math.max(0, asked.length - NAMED),
  };
}
