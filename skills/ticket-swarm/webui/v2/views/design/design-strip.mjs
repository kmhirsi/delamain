import { andList, dayOf, freshMode, NAMED, plural, runningLine, short, staleOf } from './design-fresh.mjs';

const TITLES = { old: 'Out of date', gaps: 'Needs a look', notes: 'Good to know' };

function ageWords(mode, fresh, total) {
  if (mode === 'stale') {
    const { length } = staleOf(fresh);
    return `${length} of ${plural(total, 'place')} changed since ${dayOf(fresh.stamp.at)}`;
  }
  return mode === 'unknown' ? 'the age of this capture is unknown' : null;
}

export function stripOf({ mode, fresh, total = 0, apart = 0, asked = 0, diverged = 0, target = '', walk = null }) {
  const age = ageWords(mode, fresh, total);
  const gaps = [
    walk?.failed ?? null,
    apart > 0 ? `${plural(apart, 'story', 'stories')} not captured the same way in every variant` : null,
    asked > 0 ? `${plural(asked, 'story', 'stories')} cannot be walked as written` : null,
    diverged > 0 ? `${plural(diverged, 'thing')} ${target} cannot do` : null,
  ].filter(Boolean);
  const notes = walk?.notes > 0 ? `the walk of the app found ${plural(walk.notes, 'thing')} to know` : null;
  const words = [age, ...gaps, notes].filter(Boolean);
  if (words.length === 0) {
    return null;
  }
  const quiet = !age && gaps.length === 0;
  return {
    tone: walk?.tone === 'red' ? 'red' : quiet ? (walk.tone ?? 'blue') : 'amber',
    title: age ? TITLES.old : gaps.length > 0 ? TITLES.gaps : TITLES.notes,
    text: words.join(' · '),
    act: age ? 'capture' : apart > 0 ? 'variants' : diverged > 0 ? 'plan' : asked > 0 ? 'ask' : null,
  };
}

const RISK = 'so they may plan against screens that are gone.';

export function agedOf(status, impact, host, nameOf) {
  const mode = freshMode(status);
  if (!host || !impact || (mode !== 'stale' && mode !== 'unknown')) {
    return null;
  }
  const plan = host.view === 'plan';
  if (mode === 'unknown') {
    return {
      ids: [],
      stories: [],
      text: 'the age of this capture is unknown',
      more: [
        plan ? `The planner and the designer read its shots, ${RISK}` : null,
        'Capture the screens once to update every story.',
      ]
        .filter(Boolean)
        .join(' '),
    };
  }
  const { stamp, commitsSince } = status.freshness;
  const mine = new Set([
    ...(impact.places ?? []).map(({ id }) => id),
    ...(impact.screens ?? []).map((one) => one.place),
  ]);
  const old = staleOf(status.freshness).filter(({ id }) => mine.has(id));
  if (old.length === 0) {
    return null;
  }
  const one = old.length === 1;
  const names = andList(
    old.map(({ id }) => nameOf(id)),
    NAMED,
  );
  return {
    ids: old.map(({ id }) => id),
    stories: [...new Set(old.flatMap(({ stories }) => stories))].toSorted(),
    text: `the UX map is ${plural(commitsSince, 'commit')} old, and ${plural(old.length, 'place')} this ${plan ? 'plan' : 'feature'} changes ${one ? 'has' : 'have'} changed since`,
    more: `${names} ${one ? 'was' : 'were'} captured at ${short(stamp.commit)} on ${dayOf(stamp.at)}. ${
      plan
        ? `The planner and the designer read ${one ? 'that shot' : 'those shots'}, ${RISK}`
        : 'Capture the screens again to compare.'
    }`,
  };
}

export function runningOf(capture, total) {
  const { what, how } = runningLine(capture, total);
  const of = capture?.stories?.length > 0 ? capture.stories.length : total;
  return { what, how, share: of > 0 && capture?.n > 0 ? Math.min(1, (capture.n - 1) / of) : 0 };
}
