#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { census } from './census.mjs';
import { configOf, excludeOf, globToRegExp } from './config.mjs';

export const FINDINGS = ['literal', 'inline', 'duplicate'];

function takes(line, item) {
  if (line.kinds && !line.kinds.includes(item.kind)) {
    return false;
  }
  const [files, name] = line.match.split('#');
  return globToRegExp(files).test(item.file) && (name === undefined || globToRegExp(name).test(item.name));
}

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
