import { diskTree, MAP_DOC, readThreats, THREAT_DOC, threatChanges } from '../../health/architecture-record.mjs';
import { execBeside, readMap, readStories } from '../../health/index.mjs';
import { codebaseOf, commitArchitecture, servedOf } from './webui-codebase.mjs';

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

const sameInside = (old, now) =>
  same(old.areas, now.areas) && (now.areas.length > 0 || (Boolean(now.purpose) && old.purpose === now.purpose));

function renamesOf(was, now) {
  const kept = new Set(now.map((part) => part.name));
  const known = new Set(was.map((part) => part.name));
  const gone = was.filter((part) => !kept.has(part.name));
  const renamed = {};
  for (const part of now.filter((one) => !known.has(one.name))) {
    const at = gone.findIndex((old) => sameInside(old, part));
    if (at !== -1) {
      renamed[part.name] = gone.splice(at, 1)[0].name;
    }
  }
  return { renamed, gone };
}

const sameArea = (old, now) => same({ ...old, name: '' }, { ...now, name: '' });

function areaRenames(old, part) {
  const kept = new Set(part.areas.map((area) => area.name));
  const known = new Set((old?.areas ?? []).map((area) => area.name));
  const gone = (old?.areas ?? []).filter((area) => !kept.has(area.name));
  const renamed = {};
  for (const area of part.areas.filter((one) => !known.has(one.name))) {
    const at = gone.findIndex((one) => sameArea(one, area));
    if (at !== -1) {
      renamed[area.name] = gone.splice(at, 1)[0].name;
    }
  }
  return renamed;
}

export function partChanges(before, after, tracked) {
  const was = readMap(before, tracked).parts;
  const now = readMap(after, tracked).parts;
  const { renamed, gone } = renamesOf(was, now);
  const wasParts = new Map(was.map((part) => [part.name, part]));
  const renamedAreas = {};
  const areas = Object.fromEntries(
    now.flatMap((part) => {
      const old = wasParts.get(renamed[part.name] ?? part.name);
      const names = areaRenames(old, part);
      return part.areas.map((area) => {
        const key = `${part.name}\n${area.name}`;
        if (names[area.name]) {
          renamedAreas[key] = names[area.name];
          return [key, 'renamed'];
        }
        return [
          key,
          markOf(
            old?.areas.find((one) => one.name === area.name),
            area,
          ),
        ];
      });
    }),
  );
  const parts = Object.fromEntries(
    now.map((part) => [part.name, renamed[part.name] ? 'renamed' : markOf(wasParts.get(part.name), part)]),
  );
  const removed = gone.map(({ name, purpose }) => ({ name, purpose }));
  return { parts, areas, removed, renamed, renamedAreas };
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

export async function changesOf(root, { file, before, after, exec = execBeside }) {
  if (file === THREAT_DOC) {
    return { file, ...threatChanges(before, after) };
  }
  if (file !== MAP_DOC) {
    return { file, ...storyChanges(before, after) };
  }
  return { file, ...partChanges(before, after, await trackedAt(root, exec, await headOf(root, exec))) };
}

export async function draftOf(root, { file, before, after, texts = { [file]: after }, exec = execBeside }) {
  if (file === THREAT_DOC) {
    const threatModel = readThreats(after, diskTree(root));
    const changes = await changesOf(root, { file, before, after });
    return { ...servedOf(root, { ...(await codebaseOf(root, { exec })), threatModel }), audits: {}, changes };
  }
  const sha = await headOf(root, exec);
  const snapshot = await commitArchitecture(root, { exec, sha, texts });
  return { ...servedOf(root, snapshot), changes: await changesOf(root, { file, before, after, exec }) };
}
