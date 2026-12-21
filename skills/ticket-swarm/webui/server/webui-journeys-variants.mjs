import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { TARGETS, VARIANTS, folderOf } from '../../journeys/targets.mjs';

export const RUN_GAP = 30 * 60 * 1000;

const keys = VARIANTS.map((one) => one.key);

export function runsOf(times, gap = RUN_GAP) {
  const sorted = times.toSorted((a, b) => a.at - b.at);
  const runs = [];
  for (const one of sorted) {
    const last = runs.at(-1);
    if (last && one.at - last.end <= gap) {
      last.variants.push(one.key);
      last.end = one.at;
    } else {
      runs.push({ end: one.at, variants: [one.key] });
    }
  }
  return runs.toReversed().map((run) => ({ at: new Date(run.end).toISOString(), variants: run.variants }));
}

function pathsOf(story) {
  const found = [];
  for (const target of TARGETS) {
    const same = VARIANTS.filter((one) => one.target === target.id);
    const places = same.map((one) => story.variants[one.key]?.places ?? null);
    if (places.some((one) => one === null)) {
      continue;
    }
    const groups = new Map();
    for (const [i, one] of same.entries()) {
      const id = places[i].join('>');
      groups.set(id, { variants: [...(groups.get(id)?.variants ?? []), one.key], places: places[i] });
    }
    if (groups.size > 1) {
      found.push({ target: target.id, sequences: [...groups.values()] });
    }
  }
  return found;
}

function failedOf(story, present) {
  const groups = new Map();
  for (const key of present) {
    const one = story.variants[key];
    for (const step of one?.failed ?? []) {
      const group = groups.get(step.id) ?? { step: step.id, why: step.why, variants: [], retried: true };
      group.variants.push(key);
      group.retried &&= Boolean(one.retried);
      groups.set(step.id, group);
    }
  }
  return [...groups.values()];
}

export function gapsOf(stories, present = keys, gap = RUN_GAP) {
  const gaps = [];
  for (const story of stories) {
    const times = present
      .filter((key) => story.variants[key]?.at != null)
      .map((key) => ({ key, at: story.variants[key].at }));
    if (times.length === 0) {
      continue;
    }
    const missing = present.filter((key) => story.variants[key]?.at == null);
    const runs = runsOf(times, gap);
    const failed = failedOf(story, present);
    const apart = missing.length > 0 || runs.length > 1;
    const paths = apart || failed.length > 0 ? [] : pathsOf(story);
    const fix = apart || failed.some((one) => !one.retried);
    const ask = failed.some((one) => one.retried) || paths.length > 0;
    if (fix || ask) {
      gaps.push({
        story: story.id,
        name: story.name,
        fix,
        ask,
        missing,
        runs: runs.length > 1 ? runs : [],
        paths,
        failed,
      });
    }
  }
  return gaps;
}

const kept = new Map();

function readMap(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8')).maps ?? null;
  } catch {
    return null;
  }
}

function storyTimes(dir) {
  const times = new Map();
  for (const [i, key] of keys.entries()) {
    let entries = [];
    try {
      entries = readdirSync(path.join(dir, folderOf(key)), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries.filter((one) => one.isDirectory())) {
      try {
        const at = statSync(path.join(dir, folderOf(key), entry.name, 'journey.json')).mtimeMs;
        times.set(entry.name, Object.assign(times.get(entry.name) ?? keys.map(() => null), { [i]: at }));
      } catch {
        continue;
      }
    }
  }
  return times;
}

export function variantGaps(dir) {
  const mapFile = path.join(dir, 'map.json');
  if (!existsSync(mapFile)) {
    return null;
  }
  const times = storyTimes(dir);
  const { mtimeMs, size } = statSync(mapFile);
  const signature = `${mtimeMs}|${size}|${JSON.stringify([...times])}`;
  const cached = kept.get(dir);
  if (cached?.signature === signature) {
    return cached.value;
  }
  const listed = readMap(mapFile);
  if (!listed) {
    return null;
  }
  const names = new Map();
  for (const map of Object.values(listed)) {
    for (const story of map.stories ?? []) {
      names.set(story.id, story.story);
    }
  }
  const present = keys.filter((key, i) => listed[key] && [...times.values()].some((one) => one[i] !== null));
  const mapped = (key, id) => listed[key]?.stories?.find((one) => one.id === id);
  const stories = [...times].map(([id, at]) => ({
    id,
    name: names.get(id) ?? id,
    variants: Object.fromEntries(
      keys.map((key, i) => [
        key,
        {
          at: at[i],
          places: mapped(key, id)
            ?.steps.filter((step) => (step.state ?? 'walked') === 'walked')
            .map((step) => step.place),
          failed: mapped(key, id)
            ?.steps.filter((step) => step.state === 'failed')
            .map((step) => ({ id: step.id, why: step.why })),
          retried: Boolean(mapped(key, id)?.retried),
        },
      ]),
    ),
  }));
  const gaps = gapsOf(stories, present);
  const value = {
    gaps,
    redo: gaps.filter((one) => one.fix).map((one) => one.story),
    ask: gaps.filter((one) => one.ask).map((one) => one.story),
  };
  kept.set(dir, { signature, value });
  return value;
}
