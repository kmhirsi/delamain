import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { placeOfHash, wordsOf } from './places.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const INVENTORY = path.join(HERE, 'inventory.json');
const UNCOVERED = path.join(HERE, 'uncovered.json');
const MAP = path.join(HERE, '..', '..', '..', '.claude', 'journeys', 'map.json');
export const OPEN = 'No story shows it yet.';

const FAMILIES = [
  [/: open its settings$/u, 'the settings of an agent'],
  [/^settings of the .* stage$/u, 'the settings of a stage'],
  [/^show the unit /u, 'a unit of the pipeline'],
  [
    /^#0|^(cache|export|fix|log|rework|show|speed up|translate|validate) .*( for the | of \w+(0|…))/u,
    'a ticket card of the board',
  ],
  [/^(haikusonnetopus|tier 0tier 0tier 0)human$/u, 'planned model'],
  [/^an? ticket stopped$/u, '0 ticket stopped'],
  [/^go to a ticket or run a command/u, 'the command box'],
  [/^(repo|notes)$/u, 'the repo crumb of the codebase'],
  [/^stack by (model|provider|tier)$/u, 'the stack toggle of a chart'],
  [/ladder ?(haiku ?sonnet ?opus$|tier 0 ?tier)/u, 'a model list of a stage'],
  [/ladder ?medium ?high ?xhigh$/u, 'an effort list of a stage'],
  [/soft ?hard$/u, 'a list of what a fail does'],
  [/(^| )default ?a/u, 'a list of the checks that run again'],
  [/swarm-coder ?sw/u, 'an agent definition list'],
  [/ask the optimizer/u, 'the list of the optimizer of an agent'],
  [/double the cap|stop the ticket/u, 'the list of what follows a kept ticket'],
  [/runner mode/u, 'the permission mode list of an agent'],
  [/^(bash|glob|grep|read|write|edit|webfetch|websearch|taskstop|notebookedit|monitor)$/u, 'a tool of an agent'],
];

export function keyOf(label) {
  const words = wordsOf(label)
    .replace(/ [A-Z]$/u, '')
    .replace(/(?<=[a-z])[A-Z]$/u, '')
    .toLowerCase()
    .replaceAll(/\d+/gu, '0')
    .replaceAll(/(?<=[a-z])0+(?= |$)/gu, '')
    .replace(/ 0$/u, '');
  if (words.endsWith(' (0)')) {
    return 'a finding';
  }
  if (/ › |→|^0\S* (names?|files?)$/u.test(words)) {
    return 'a part of the map, or a link between parts';
  }
  return FAMILIES.find(([pattern]) => pattern.test(words))?.[1] ?? words;
}

const EXTERNAL = new Set(['review pr', 'review prb']);

const NOT_NAMED = new Set(['a finding', '0']);

export const viewOf = (hash) => placeOfHash(`#${hash}`);

export function inventoryOf(report) {
  const views = new Map();
  for (const { hash, rows } of Object.values(report.clicks)) {
    const keys = views.get(viewOf(hash)) ?? views.set(viewOf(hash), new Set()).get(viewOf(hash));
    for (const row of rows) {
      const key = keyOf(row.label);
      if (!EXTERNAL.has(key) && !NOT_NAMED.has(key)) {
        keys.add(key);
      }
    }
  }
  return Object.fromEntries(
    [...views].toSorted(([a], [b]) => a.localeCompare(b)).map(([view, keys]) => [view, [...keys].toSorted()]),
  );
}

const squash = (key) => key.replaceAll(/\s+/gu, '');

export function missesOf(inventory, map) {
  const stand = (view) => {
    const pressed = new Set();
    const shown = new Set();
    for (const place of map.places.filter((one) => one.id === view || one.kind !== 'view')) {
      for (const spot of place.spots ?? []) {
        pressed.add(squash(keyOf(spot.label)));
      }
      for (const gap of place.gaps ?? []) {
        shown.add(squash(keyOf(gap.label)));
      }
    }
    return { pressed, shown };
  };
  return Object.entries(inventory).flatMap(([view, keys]) => {
    const { pressed, shown } = stand(view);
    return keys
      .filter((key) => !pressed.has(squash(key)))
      .map((key) => ({ id: `${view}|${key}`, view, key, state: shown.has(squash(key)) ? 'unpressed' : 'unseen' }));
  });
}

export function gateOf(misses, uncovered) {
  const missed = new Set(misses.map((miss) => miss.id));
  return {
    fresh: misses.filter((miss) => !(miss.id in uncovered)),
    stale: Object.keys(uncovered).filter((id) => !missed.has(id)),
  };
}

const read = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback);
const write = (file, data) => writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
const arg = (name) => process.argv[process.argv.indexOf(name) + 1];

function main() {
  if (process.argv.includes('--inventory')) {
    write(INVENTORY, inventoryOf(JSON.parse(readFileSync(arg('--inventory'), 'utf8'))));
    console.log(`Wrote ${path.relative(process.cwd(), INVENTORY)}`);
    return 0;
  }
  const file = process.argv.includes('--map') ? arg('--map') : MAP;
  if (!existsSync(file)) {
    console.error(`No map at ${file}: run the journeys first (npm run journeys).`);
    return 2;
  }
  const variant = process.argv.includes('--variant') ? arg('--variant') : 'web-pc-dark';
  const map = JSON.parse(readFileSync(file, 'utf8')).maps[variant];
  const misses = missesOf(read(INVENTORY, {}), map);
  const uncovered = read(UNCOVERED, {});
  if (process.argv.includes('--update')) {
    const next = Object.fromEntries(
      misses.map((miss) => [miss.id, uncovered[miss.id] ?? OPEN]).toSorted(([a], [b]) => a.localeCompare(b)),
    );
    write(UNCOVERED, next);
    console.log(
      `Wrote ${path.relative(process.cwd(), UNCOVERED)}: ${Object.keys(next).length} controls no story presses.`,
    );
    return 0;
  }
  const { fresh, stale } = gateOf(misses, uncovered);
  for (const miss of fresh) {
    console.error(
      `NEW  ${miss.view}: "${miss.key}" is ${miss.state === 'unseen' ? 'on no shot' : 'on a shot, no story presses it'}`,
    );
  }
  for (const id of stale) {
    console.error(`DONE ${id}: a story presses it now (or the app lost it): take it out of uncovered.json`);
  }
  const open = Object.values(uncovered).filter((why) => why === OPEN).length;
  console.log(
    `${misses.length} of the controls of the sweep are not pressed by a story; ${open} of them have no reason yet.`,
  );
  return fresh.length + stale.length > 0 ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
