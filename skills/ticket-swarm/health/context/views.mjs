import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { ACCEPTED_DOC } from '../architecture/architecture-accepted.mjs';
import { architectureFile, isSource, READER } from '../architecture/architecture.mjs';
import { MAP_PLACEHOLDER, readMap } from '../architecture/map-reader.mjs';
import { readStories } from '../architecture/stories-reader.mjs';
import { delamain, result, trackedFiles } from '../registry/shared.mjs';

const PLACED_LEAST = 0.8;
const FEATURE_DIRS = ['src/features', 'features'];
const LISTED = 5;
const MAP = 'docs/MAP.md';
const STORIES = 'docs/STORIES.md';
const SPEC = 'docs/design/design-spec.json';
const REPORT = 'docs/design/DESIGN-REPORT.md';
const DESIGN = path.join(import.meta.dirname, '..', '..', '..', 'design-spec', 'spec.mjs');

const has = (root, file) => existsSync(path.join(root, ...file.split('/')));

const entries = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []);

function listed(names) {
  const more = names.length - LISTED;
  return `${names.slice(0, LISTED).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

const LINKS = `Then run ${delamain('findings')} and close each story finding it lists: name the right file of the step, or, where two parts really talk by a message, an HTTP route, a command or a file, write a "Contract:" line under the part that offers it in ${MAP}. Never write a link that is not in the code.`;

const WRITE_MAP = {
  prompt: `Use /map-codebase to write ${MAP} for this repo in the format of that skill: a "##" heading for each part of the product, a bullet with a bold name for each area, and the files of each area in backticks. The Architecture view draws only that format. Keep what the old map says that is still true. Then check that Health passes its row: run ${delamain('health --only map-doc')}.`,
};

const WRITE_STORIES = {
  prompt: `Use /map-codebase to write ${STORIES} for this repo in the format of that skill: the user stories of the product, each with the steps a user takes and the file of each step, so the Architecture and UX views can walk them. ${LINKS}`,
};

const LINK_STORIES = { prompt: `Repair ${STORIES} and ${MAP} with /map-codebase. ${LINKS}` };

const READ_UI = {
  prompt: `Read the UI of this repo and write its design spec: run node "${DESIGN}" in the repo, then check ${SPEC} and ${REPORT}.`,
};

const count = (n, word, many = `${word}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? word : many}`;

function placedOn(text, tracked) {
  const { parts } = readMap(text, tracked);
  const placed = new Set(
    parts.flatMap((part) => [...part.interfaceFiles, ...part.areas.flatMap((area) => area.files)]),
  );
  const files = tracked.filter(isSource);
  return { parts: parts.length, files: files.length, placed: files.filter((file) => placed.has(file)).length };
}

function mapDoc(root) {
  if (!has(root, MAP)) {
    return result('fail', `${MAP} is missing`, WRITE_MAP);
  }
  const text = readFileSync(path.join(root, ...MAP.split('/')), 'utf8');
  if (text.includes(MAP_PLACEHOLDER)) {
    return result('fail', `${MAP} is still the empty map that setup wrote`, WRITE_MAP);
  }
  const { files, placed, parts } = placedOn(text, trackedFiles(root));
  const onMap = `${placed.toLocaleString('en-US')} of ${count(files, 'file')} on the map`;
  if (files > 0 && placed === 0) {
    return result('fail', `${MAP} is in a form Architecture cannot draw: ${onMap}`, WRITE_MAP);
  }
  const features = FEATURE_DIRS.flatMap((dir) => entries(path.join(root, dir)))
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  const words = new Set(text.toLowerCase().split(/[^\w-]+/u));
  const missing = features.filter((name) => !words.has(name.toLowerCase()));
  if (missing.length > 0) {
    return result('warn', `${MAP} does not name: ${listed(missing)}`, {
      prompt: `${MAP} does not name these feature folders: ${missing.join(', ')}. Add each one to the map.`,
    });
  }
  if (files > 0 && placed / files < PLACED_LEAST) {
    return result('warn', `${MAP}: ${onMap}`, {
      prompt: `Use /map-codebase in its Update mode: ${MAP} has ${onMap}. Place the files that are not on it.`,
    });
  }
  return result('pass', files > 0 ? `${count(parts, 'part')} · ${onMap}` : MAP);
}

const GAPS = {
  'story-step-broken': (n) => `${count(n, 'step')} with no link in the code`,
  'surface-no-story': (n) => `${count(n, 'surface')} with no story`,
  'story-no-path': (n) => `${count(n, 'story', 'stories')} with no steps`,
};

const pathsOf = (stories) => JSON.stringify(stories.map(({ name, steps }) => [name, steps.map((step) => step.file)]));

function recorded(root, stories) {
  try {
    const kept = JSON.parse(readFileSync(architectureFile(root), 'utf8'));
    return kept.reader === READER && pathsOf(kept.stories ?? []) === pathsOf(stories) ? (kept.findings ?? []) : null;
  } catch {
    return null;
  }
}

function storiesDoc(root) {
  if (!has(root, STORIES)) {
    return result('fail', `${STORIES} is missing`, WRITE_STORIES);
  }
  const stories = readStories(readFileSync(path.join(root, ...STORIES.split('/')), 'utf8')).surfaces.flatMap(
    (surface) => surface.stories,
  );
  if (stories.length === 0) {
    return result('fail', `${STORIES} has no story that Delamain can read`, WRITE_STORIES);
  }
  const findings = recorded(root, stories);
  if (!findings) {
    return result('pass', `${count(stories.length, 'story', 'stories')}, links to the code not read yet`);
  }
  const found = Map.groupBy(findings, (one) => one.kind);
  const gaps = Object.keys(GAPS).filter((kind) => found.has(kind));
  const words = [count(stories.length, 'story', 'stories'), ...gaps.map((kind) => GAPS[kind](found.get(kind).length))];
  return gaps.length > 0 ? result('warn', words.join(', '), LINK_STORIES) : result('pass', words[0]);
}

const present = (file, fix) => (root) =>
  has(root, file) ? result('pass', file) : result('fail', `${file} is missing`, fix);

function accepted(root) {
  return has(root, ACCEPTED_DOC) ? result('pass', ACCEPTED_DOC) : result('skip', `no ${ACCEPTED_DOC}`);
}

const check = (id, view, title, run, more = {}) => ({
  id,
  group: 'views',
  view,
  title,
  blocking: false,
  run,
  ...more,
});

export const viewsChecks = [
  check('map-doc', 'architecture', 'Map', mapDoc),
  check('accepted-findings', 'architecture', 'Accepted findings', accepted, { optional: true }),
  check('stories-doc', 'journeys', 'Stories', storiesDoc),
  check('design-spec', 'ui', 'Design spec', present(SPEC, READ_UI)),
  check('design-report', 'ui', 'Design report', present(REPORT, READ_UI)),
];
