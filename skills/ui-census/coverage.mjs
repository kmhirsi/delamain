#!/usr/bin/env node
// The coverage gate of a UI census (docs/UI-CENSUS.md): every item of the census is shown by the UI view or excused
// with a reason, or the gate fails. The guarantee does not rest on the explorers: an item they skip or judge badly is
// still in the census, and still uncovered until the config names it.
//
//   node skills/ui-census/coverage.mjs <repo> [--config <file>]
//
// The config is `ui-census.json` at the repo root:
//   { "exclude": [{ "match": "<glob>", "reason": "..." }],        files that are not the product's UI at all
//     "shown":   [{ "match": "<glob>", "kinds": [...], "where": "..." }],   where the UI view shows them
//     "excused": [{ "match": "<glob>", "kinds": [...], "reason": "..." }],  approved exceptions
//     "baseline": { "literal": 0, "inline": 0, "duplicate": 0 } }        approved counts of the findings
// A `match` is a glob over the file path (`*` within a folder, `**` across), or `<glob>#<name>` to match item names
// too. `kinds` limits a line to those kinds of item; left out, it takes every kind.
import { pathToFileURL } from 'node:url';
import { census } from './census.mjs';
import { configOf, excludeOf, globToRegExp } from './config.mjs';

/**
 * The kinds of item that are findings, not inventory: a hand-written value, an inline style, a copy. A UI view does
 * not show them; the config holds their count to a ratchet instead, which only goes down.
 */
export const FINDINGS = ['literal', 'inline', 'duplicate'];

/** Whether `line` of the config takes `item`. */
function takes(line, item) {
  if (line.kinds && !line.kinds.includes(item.kind)) {
    return false;
  }
  const [files, name] = line.match.split('#');
  return globToRegExp(files).test(item.file) && (name === undefined || globToRegExp(name).test(item.name));
}

/**
 * The coverage of `inventory` under `config`: `{ shown, excused, uncovered, unused, counts, ratchet }`. An inventory
 * item is uncovered unless a line shows or excuses it. A finding counts toward its kind unless a line excuses it, and
 * `ratchet` lists each kind whose count is not its baseline: over it fails, and under it asks for the lower number,
 * so a paid-down finding cannot come back. `unused` lists each config line that takes no item, so a line cannot
 * outlive what it was written for.
 */
export function coverage(inventory, config) {
  const shown = [];
  const excused = [];
  const uncovered = [];
  const used = new Set();
  const counts = Object.fromEntries(FINDINGS.map((kind) => [kind, 0]));
  for (const item of inventory.items) {
    if (FINDINGS.includes(item.kind)) {
      const excuse = (config.excused ?? []).find((line) => line.kinds?.includes(item.kind) && takes(line, item));
      if (excuse) {
        excused.push(item);
        used.add(excuse);
      } else {
        counts[item.kind] += 1;
      }
      continue;
    }
    const show = (config.shown ?? []).find((line) => takes(line, item));
    const excuse = show ? undefined : (config.excused ?? []).find((line) => takes(line, item));
    if (show) {
      shown.push(item);
      used.add(show);
    } else if (excuse) {
      excused.push(item);
      used.add(excuse);
    } else {
      uncovered.push(item);
    }
  }
  const unused = [...(config.shown ?? []), ...(config.excused ?? [])].filter((line) => !used.has(line));
  const ratchet = FINDINGS.filter((kind) => counts[kind] !== (config.baseline?.[kind] ?? 0)).map((kind) => ({
    kind,
    count: counts[kind],
    baseline: config.baseline?.[kind] ?? 0,
  }));
  return { shown, excused, uncovered, unused, counts, ratchet };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [root = '.', ...rest] = process.argv.slice(2);
  const config = configOf(root, rest.includes('--config') ? rest[rest.indexOf('--config') + 1] : undefined);
  const result = coverage(census(root, { exclude: excludeOf(config) }), config);
  for (const item of result.uncovered.slice(0, 50)) {
    console.log(`uncovered ${item.id}${item.detail ? ` (${item.detail.split('\n')[0].slice(0, 80)})` : ''}`);
  }
  for (const line of result.unused) {
    console.log(`unused config line ${JSON.stringify(line)}`);
  }
  for (const { kind, count, baseline } of result.ratchet) {
    console.log(
      count > baseline
        ? `${kind}: ${count} is over the baseline ${baseline}: pay the new ones down, or excuse them with a reason`
        : `${kind}: ${count} is under the baseline ${baseline}: lower "baseline.${kind}" to ${count}`,
    );
  }
  console.log(
    JSON.stringify({
      shown: result.shown.length,
      excused: result.excused.length,
      uncovered: result.uncovered.length,
      unused: result.unused.length,
      findings: result.counts,
    }),
  );
  const failed = result.uncovered.length + result.unused.length + result.ratchet.length;
  process.exitCode = failed > 0 ? 1 : 0;
}
