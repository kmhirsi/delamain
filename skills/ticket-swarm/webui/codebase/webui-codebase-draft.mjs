import { architectureOf, MAP_DOC } from '../../health/architecture-record.mjs';
import { execFile, readMap, readStories } from '../../health/index.mjs';
import { servedOf } from './webui-codebase.mjs';

const BUFFER = { maxBuffer: 256 * 1024 * 1024 };

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const markOf = (old, now) => {
  if (!old) {
    return 'new';
  }
  return same(old, now) ? 'same' : 'changed';
};

const storiesIn = (text) =>
  text === null
    ? []
    : readStories(text).surfaces.flatMap((surface) =>
        surface.stories.map((story) => ({ ...story, surface: surface.name, part: surface.part ?? null })),
      );

const stepFace = ({ text, file, frame }) => ({ text, file, frame });

const storyFace = ({ name, text, surface, part, steps }) => ({ name, text, surface, part, steps: steps.map(stepFace) });

export function storyChanges(before, after) {
  const was = new Map(storiesIn(before).map((story) => [story.id, story]));
  const now = storiesIn(after);
  const stories = Object.fromEntries(
    now.map((story) => {
      const old = was.get(story.id);
      const steps = story.steps.map((step, at) => {
        const prior = old?.steps[at];
        return prior ? markOf(stepFace(prior), stepFace(step)) : 'new';
      });
      const dropped = old ? Math.max(0, old.steps.length - story.steps.length) : 0;
      return [story.id, { mark: markOf(old && storyFace(old), storyFace(story)), steps, dropped }];
    }),
  );
  const kept = new Set(now.map((story) => story.id));
  const removed = [...was.values()]
    .filter((story) => !kept.has(story.id))
    .map(({ id, name, surface, text, steps }) => ({ id, name, surface, text, steps: steps.length }));
  return { stories, removed };
}

export function partChanges(before, after, tracked) {
  const was = readMap(before, tracked).parts;
  const now = readMap(after, tracked).parts;
  const wasAreas = new Map(was.flatMap((part) => part.areas.map((area) => [`${part.name}\n${area.name}`, area])));
  const areas = Object.fromEntries(
    now.flatMap((part) =>
      part.areas.map((area) => {
        const key = `${part.name}\n${area.name}`;
        return [key, markOf(wasAreas.get(key), area)];
      }),
    ),
  );
  const wasParts = new Map(was.map((part) => [part.name, part]));
  const parts = Object.fromEntries(now.map((part) => [part.name, markOf(wasParts.get(part.name), part)]));
  const names = new Set(now.map((part) => part.name));
  const removed = was.filter((part) => !names.has(part.name)).map(({ name, purpose }) => ({ name, purpose }));
  return { parts, areas, removed };
}

async function headOf(root, exec) {
  try {
    const out = await exec('git', ['-C', root, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
    return String(out ?? '').trim() || undefined;
  } catch {
    return undefined;
  }
}

async function trackedAt(root, exec, sha) {
  if (!sha) {
    return [];
  }
  const out = await exec('git', ['-C', root, '-c', 'core.quotepath=off', 'ls-tree', '-r', '--name-only', sha], BUFFER);
  return String(out ?? '')
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
}

export async function draftOf(root, { file, before, after, exec = execFile }) {
  const sha = await headOf(root, exec);
  const snapshot = await architectureOf(root, { exec, sha, texts: { [file]: after } });
  const changes =
    file === MAP_DOC ? partChanges(before, after, await trackedAt(root, exec, sha)) : storyChanges(before, after);
  return { ...servedOf(root, snapshot), changes: { file, ...changes } };
}
