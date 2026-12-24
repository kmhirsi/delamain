import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { ACCEPTED_DOC } from '../architecture/architecture-accepted.mjs';
import { result } from '../registry/shared.mjs';

const FEATURE_DIRS = ['src/features', 'features'];
const LISTED = 5;
export const MAP_PLACEHOLDER = 'Add key modules and feature folders here as the codebase grows.';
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

const WRITE_MAP = {
  prompt: `Use /codebase-design to write ${MAP} for this repo: one section per part of the product, with the folders and files that make it, so the Architecture view can draw the map.`,
};

const WRITE_STORIES = {
  prompt: `Write ${STORIES} for this repo: the user stories of the product, each with the steps a user takes, so the Journeys view can walk them.`,
};

const READ_UI = {
  prompt: `Read the UI of this repo and write its design spec: run node "${DESIGN}" in the repo, then check ${SPEC} and ${REPORT}.`,
};

function mapDoc(root) {
  if (!has(root, MAP)) {
    return result('fail', `${MAP} is missing`, WRITE_MAP);
  }
  const text = readFileSync(path.join(root, ...MAP.split('/')), 'utf8');
  if (text.includes(MAP_PLACEHOLDER)) {
    return result('warn', `${MAP} is still the empty map that setup wrote`, WRITE_MAP);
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
  return result('pass', features.length > 0 ? `${MAP} · covers ${features.length} feature folders` : MAP);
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
  check('stories-doc', 'journeys', 'Stories', present(STORIES, WRITE_STORIES)),
  check('design-spec', 'ui', 'Design spec', present(SPEC, READ_UI)),
  check('design-report', 'ui', 'Design report', present(REPORT, READ_UI)),
];
