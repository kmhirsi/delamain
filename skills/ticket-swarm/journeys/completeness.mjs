// The gate of the journeys: every control that the sweep of the Web UI found (`inventory.json`, from a report of
// `npm run bench:webui`) must be on the shot of a place of the map and pressed by a story, or be named in
// `uncovered.json` with the reason. A control that is new to the app, and in neither, fails the gate; a control of
// `uncovered.json` that a story now presses fails it too, so the list only shrinks.
//
// Usage: node completeness.mjs [--map <map.json>] [--variant <id>]      check the map against the list
//        node completeness.mjs --inventory <report.json>                 write inventory.json from a sweep report
//        node completeness.mjs --update                                  write uncovered.json from the check
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { placeOfHash, wordsOf } from './places.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const INVENTORY = path.join(HERE, 'inventory.json');
const UNCOVERED = path.join(HERE, 'uncovered.json');
const MAP = path.join(HERE, '..', '..', '..', '.claude', 'journeys', 'map.json');
/** The reason that `--update` writes for a control nobody looked at yet. */
export const OPEN = 'No story shows it yet.';

/** The controls that one list of the app repeats for each row of its data: the pattern of their words, and their kind. */
const FAMILIES = [
  [/: open its settings$/u, 'the settings of an agent'],
  [/^settings of the .* stage$/u, 'the settings of a stage'],
  [/^show the unit /u, 'a unit of the pipeline'],
  [
    /^#0|^(cache|export|fix|log|rework|show|speed up|translate|validate) .*( for the | of \w+(0|…))/u,
    'a ticket card of the board',
  ],
  // A select is told in a sweep by the names of its options, and in a story by its label.
  [/^(haikusonnetopus|tier 0tier 0tier 0)human$/u, 'planned model'],
  // The red lead of the status bar says "A ticket stopped" with no stopped ticket in view, else the count.
  [/^an? ticket stopped$/u, '0 ticket stopped'],
  // The command box of the top bar, with or without its ellipsis and its key.
  [/^go to a ticket or run a command/u, 'the command box'],
  // The first crumb of the Codebase route is the repo, named by its folder in a repo with a name.
  [/^(repo|notes)$/u, 'the repo crumb of the codebase'],
  // The toggle of a chart says what it stacks by next: one control, two words.
  [/^stack by (model|provider)$/u, 'the stack toggle of a chart'],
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

/**
 * What tells a control from the others in a view: its words as the map says them, with each number as 0 and a count
 * after a word dropped. A control that the data repeats (a finding, a part of the map and the links between
 * parts) is one control: they are told by their kind.
 */
export function keyOf(label) {
  // The key that a button shows (Allow A) is no part of its words: spaced in a journey, glued in a sweep.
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

/**
 * The links that leave the app for another site: the pull request on GitHub. They are no view of the app, so the
 * inventory has none of them and no story has to press them.
 */
const EXTERNAL = new Set(['review pr', 'review prb']);

/**
 * Keys that are no control a story can name: a finding row (the demo's rows read like the links between parts, so
 * the gate cannot tell the two; the Codebase story presses one) and the counter of the Feature head.
 */
const NOT_NAMED = new Set(['a finding', '0']);

/** The view of a hash of the sweep (`feature/250` is the Feature view). */
export const viewOf = (hash) => placeOfHash(`#${hash}`);

/**
 * The controls of a sweep report, by view: each control's key once. A view with several hashes (a feature per ticket
 * count) is one view.
 * @param {{ clicks: Record<string, { hash: string, rows: { label: string }[] }> }} report
 * @returns {Record<string, string[]>} views and keys, both sorted
 */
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

/**
 * The sweep glues the words of a control that sit in two elements ("claude codedefault"), a journey spaces them
 * ("Claude Code default"): two keys are one when they are the same without spaces.
 */
const squash = (key) => key.replaceAll(/\s+/gu, '');

/**
 * Where each control of `inventory` stands on `map`: `pressed` (on the shot of a place of its view, or of a panel or
 * a tab over one, and a story used it), `unpressed` (on a shot, no story used it) or `unseen` (on no shot).
 * Only what is not `pressed` is given.
 * @param {Record<string, string[]>} inventory
 * @param {{ places: { id: string, kind: string, spots: { label: string }[], gaps: { label: string }[] }[] }} map
 * @returns {{ id: string, view: string, key: string, state: 'unpressed' | 'unseen' }[]} `id` is `<view>|<key>`
 */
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

/**
 * The gate: the misses that are in no list (`fresh`) and the entries of the list that are no miss now (`stale`: a
 * story presses the control, or the app no longer has it).
 * @param {{ id: string }[]} misses
 * @param {Record<string, string>} uncovered ids and the reason each is not covered
 */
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

/** Run from the command line. */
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
