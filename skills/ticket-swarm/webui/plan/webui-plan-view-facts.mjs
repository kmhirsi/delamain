import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { captureIn } from '../../journeys/own-repo.mjs';
import { readJson, readStamp } from '../../runner/interface-files.mjs';
import { mapGaps } from '../codebase/webui-codebase-map.mjs';
import { designSpecOf, savedOf } from '../server/webui-design-spec.mjs';

const TOP = 5;
const EXAMPLES = 3;
const LOG_LINES = 30;
const LOG_MAX = 3000;
const START_S = 40;
const STORY_S = 36;

export const RULES_FILE = '.claude/swarm/design-rules.md';
const MAP_FILE = '.claude/journeys/map.json';

export class ViewError extends Error {
  constructor(why, log = '') {
    super(why);
    this.name = 'ViewError';
    this.log = log;
  }
}

const list = (value) => (Array.isArray(value) ? value : []);
const lastLines = (text) =>
  String(text ?? '')
    .split(/\r?\n/u)
    .filter((line) => line.trim())
    .slice(-LOG_LINES)
    .join('\n')
    .slice(-LOG_MAX);

export const logOf = (root) => {
  try {
    return lastLines(readFileSync(path.join(root, '.claude', 'journeys.out'), 'utf8'));
  } catch {
    return '';
  }
};

const mapsIn = (root) => Object.values(readJson(path.join(root, MAP_FILE))?.maps ?? {});

function placeNames(root) {
  return new Map(mapsIn(root).flatMap((map) => list(map?.places).map(({ id, name }) => [id, name ?? id])));
}

const stillThere = (root, own) => {
  const dir = path.join(path.dirname(captureIn(root)), 'stories');
  return (id) => !own || existsSync(path.join(dir, `${id}.mjs`));
};

export function uxFact(root, status, own) {
  const { report, walk, freshness } = status;
  if (!report) {
    return walk?.ok === false && !walk.app
      ? { state: 'none', cause: 'no-app', say: walk.reason ?? null }
      : { state: 'none', cause: 'not-made' };
  }
  const { stamp, head, at, places = [], stale = [], unknown = [], commitsSince = null } = freshness ?? {};
  if (!stamp) {
    return { state: 'behind', own, whole: true, stories: [], total: 0, since: status.at, commits: null, top: [] };
  }
  const kept = Object.keys(readStamp(root)?.stories ?? {}).filter(stillThere(root, own));
  const behind = head ? kept.filter((id) => stale.includes(id) || unknown.includes(id)) : [];
  const base = { own, total: kept.length, since: at, commits: commitsSince };
  if (behind.length === 0) {
    return { ...base, state: 'ok' };
  }
  const names = placeNames(root);
  const whole = !own || behind.length === kept.length;
  return {
    ...base,
    state: 'behind',
    whole,
    stories: behind,
    seconds: own ? START_S + STORY_S * behind.length : (walk?.seconds ?? null),
    top: places
      .filter((place) => place.commits > 0)
      .slice(0, TOP)
      .map(({ id, commits }) => ({ name: names.get(id) ?? id, commits })),
  };
}

const lowRules = (text) => text.replaceAll('\r\n', '\n');

export async function uiFact(root, { read = designSpecOf } = {}) {
  try {
    const { spec, report } = await read(root);
    if (spec.grade?.verdict === 'no-ui') {
      return { state: 'none', cause: 'no-ui' };
    }
    const file = path.join(root, RULES_FILE);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, lowRules(report));
    const saved = savedOf(root, report);
    return { state: 'ok', rules: true, oldReport: saved && !saved.current ? saved.path : null };
  } catch (error) {
    return { state: 'failed', why: 'The rules could not be read from the code.', log: lastLines(error.message) };
  }
}

export async function mapFact(root, { read = mapGaps } = {}) {
  let found;
  try {
    found = await read(root);
  } catch {
    return { state: 'none', cause: 'no-git' };
  }
  const { made, draft, unmapped, gone } = found;
  if (!made) {
    return { state: 'none', cause: 'not-made' };
  }
  const base = { missing: unmapped.length, gone: gone.length, draft: Boolean(draft) };
  return unmapped.length + gone.length === 0
    ? { ...base, state: 'ok' }
    : { ...base, state: 'behind', files: [...unmapped, ...gone].slice(0, EXAMPLES) };
}

const UX_CAUSES = [
  [/playwright-core/u, 'Delamain misses its package playwright-core. Install Delamain again, then try again.'],
  [
    /distribution 'chrome' is not found|Executable doesn't exist|browserType\.launch|Failed to launch/u,
    'Chrome could not start on this PC. Install Google Chrome, or close some programs, then try again.',
  ],
];

export function uxCause(root, walk) {
  const log = logOf(root);
  const known = UX_CAUSES.find(([sign]) => sign.test(log))?.[1];
  const said = walk?.ok === false ? [walk.reason, walk.next].filter(Boolean).join(' ') : '';
  return new ViewError(said || known || 'The capture stopped before it wrote new pictures.', log);
}

const MAP_CAUSES = [
  [/^Stopped\.$/u, 'It was stopped in the Architecture view.'],
  [/timed out/iu, 'The agent took more than 20 minutes and was stopped.'],
  [/usage limit|limit reached|rate limit|quota/iu, 'The model has reached its usage limit.'],
  [/ENOENT|not recognized|command not found/u, 'The program that runs the model could not start.'],
  [/SKILL\.md/u, 'The skill that writes the map is missing. Install Delamain again, then try again.'],
];

export function mapCause(error, run = null) {
  if (error instanceof ViewError) {
    return error;
  }
  const text = String(error?.message ?? '');
  const steps = list(run?.steps)
    .filter((step) => step.startedAt && step.id !== 'review')
    .map(({ name, detail }) => [name, detail].filter(Boolean).join(': '));
  const why = MAP_CAUSES.find(([sign]) => sign.test(text))?.[1];
  return new ViewError(why ?? 'The agent stopped before it gave a whole map.', lastLines([...steps, text].join('\n')));
}

export function shotOf(root, session, screen) {
  if (screen?.component || screen?.exists === false) {
    return null;
  }
  const placed = list(session.impact?.screens).find((one) => one.id === screen?.id)?.place;
  const place = placed || screen?.view;
  const maps = place ? (readJson(path.join(root, MAP_FILE))?.maps ?? {}) : {};
  const map = maps[`web-pc-${screen.theme ?? 'dark'}`] ?? maps['web-pc-dark'] ?? Object.values(maps)[0];
  const shot = list(map?.places).find((one) => one.id === place)?.shot;
  const file = shot ? path.join(root, '.claude', 'journeys', shot) : null;
  return file && existsSync(file) ? `.claude/journeys/${shot}` : null;
}
