#!/usr/bin/env node
// The shards of a census (docs/UI-CENSUS.md): the work of one cheap explorer each. A shard holds about `perShard`
// weight of items and at most `maxLines` lines to read, and files that import each other stay together, so one
// explorer sees a component beside its copy. The count of explorers is the weight over `perShard`, never chosen.
//
//   node skills/ui-census/shard.mjs <inventory.json> <out-dir> [--per 40] [--lines 1500] [--budget <explorers>] [--view <file>]
//
// It writes `shard-NN.md`, the brief of each explorer, and `shards.json`. Over a budget, the heaviest shards run and
// the rest are listed as not covered: the census never samples in silence.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** The verdicts an explorer may give an item. */
export const VERDICTS = ['ok', 'variant', 'digression', 'duplicate', 'exception', 'dead'];

/** The groups of files that import each other, by union-find over the imports of the census. */
export function clustersOf(files) {
  const parent = new Map(files.map((file) => [file.path, file.path]));
  const find = (p) => {
    let root = p;
    while (parent.get(root) !== root) {
      root = parent.get(root);
    }
    parent.set(p, root);
    return root;
  };
  for (const file of files) {
    for (const other of file.imports) {
      if (parent.has(other)) {
        parent.set(find(file.path), find(other));
      }
    }
  }
  return [...Map.groupBy(files, (file) => find(file.path)).values()];
}

const sumOf = (list, key) => list.reduce((sum, one) => sum + one[key], 0);

/** Split a group too large for one shard into parts that fit: by file, then a large file by its items. */
function partsOf(group, itemsOf, perShard, maxLines) {
  const parts = [];
  let current = { files: [], items: [], weight: 0, lines: 0 };
  const flush = () => {
    if (current.items.length > 0) {
      parts.push(current);
    }
    current = { files: [], items: [], weight: 0, lines: 0 };
  };
  for (const file of group.toSorted((a, b) => a.path.localeCompare(b.path))) {
    const items = itemsOf.get(file.path) ?? [];
    if (file.weight > perShard || file.lines > maxLines) {
      flush();
      // A file over a shard is read in ranges of lines, each with its own items.
      const chunks = Math.max(Math.ceil(file.weight / perShard), Math.ceil(file.lines / maxLines));
      const span = Math.ceil(Math.max(file.lines, 1) / chunks);
      for (let n = 0; n < chunks; n += 1) {
        const from = n * span + 1;
        const to = n === chunks - 1 ? Math.max(file.lines, 1) : (n + 1) * span;
        const inside = items.filter((item) =>
          n === chunks - 1 ? item.line >= from : item.line >= from && item.line <= to,
        );
        if (inside.length > 0) {
          parts.push({
            files: [{ path: file.path, from, to }],
            items: inside,
            weight: sumOf(inside, 'weight'),
            lines: to - from + 1,
          });
        }
      }
      continue;
    }
    if (current.weight + file.weight > perShard || current.lines + file.lines > maxLines) {
      flush();
    }
    current.files.push({ path: file.path });
    current.items.push(...items);
    current.weight += file.weight;
    current.lines += file.lines;
  }
  flush();
  return parts;
}

/**
 * The shards of `inventory`, heaviest first: `{ shards, uncovered }`. Groups of files that import each other are packed
 * whole when they fit (first fit, heaviest first), and split when they do not.
 * @param {{ files: any[], items: any[] }} inventory
 * @param {{ perShard?: number, maxLines?: number, budget?: number }} [options]
 */
export function shard(inventory, { perShard = 40, maxLines = 1500, budget = Infinity } = {}) {
  const itemsOf = Map.groupBy(inventory.items, (item) => item.file);
  const groups = clustersOf(inventory.files)
    .map((group) => ({ group, weight: sumOf(group, 'weight'), lines: sumOf(group, 'lines') }))
    .toSorted((a, b) => b.weight - a.weight);
  const bins = [];
  for (const { group, weight, lines } of groups) {
    if (weight > perShard || lines > maxLines) {
      bins.push(...partsOf(group, itemsOf, perShard, maxLines));
      continue;
    }
    const items = group.flatMap((file) => itemsOf.get(file.path) ?? []);
    if (items.length === 0) {
      continue;
    }
    const bin = bins.find((one) => one.weight + weight <= perShard && one.lines + lines <= maxLines);
    const files = group.map((file) => ({ path: file.path }));
    if (bin) {
      bin.files.push(...files);
      bin.items.push(...items);
      bin.weight += weight;
      bin.lines += lines;
    } else {
      bins.push({ files, items, weight, lines });
    }
  }
  const ordered = bins.toSorted((a, b) => b.weight - a.weight);
  const named = ordered.map((bin, n) => ({
    id: `shard-${String(n + 1).padStart(2, '0')}`,
    files: bin.files,
    items: bin.items.map((item) => item.id),
    weight: Math.round(bin.weight * 10) / 10,
    lines: bin.lines,
  }));
  return { shards: named.slice(0, budget), uncovered: named.slice(budget) };
}

/** The brief of the explorer of `one`: what to read, every item to judge, and the row to return for each. */
export function briefOf(one, inventory, view) {
  const byId = new Map(inventory.items.map((item) => [item.id, item]));
  const files = one.files.map((file) => `- \`${file.path}\`${file.from ? ` lines ${file.from} to ${file.to}` : ''}`);
  const items = one.items.map((id) => {
    const item = byId.get(id);
    return `- \`${id}\`${item.detail ? `: ${item.detail.replaceAll('\n', ' ').slice(0, 140)}` : ''}`;
  });
  return `# UI census, ${one.id}

Read-only. Read the files below (only these, and only the lines given), then judge every item listed. You may open a
file the listed ones import to answer a question, but you judge only the items listed.

## Files

${files.join('\n')}

## Items (${one.items.length})

${items.join('\n')}

## What to return

One JSON line per item, every item, in any order, and nothing else:

\`\`\`json
{"id": "<the id as listed>", "verdict": "ok|variant|digression|duplicate|exception|dead", "what": "<what it is, in 12 words or fewer>", "variants": ["<each mode, size, state or tone it has>"], "usedBy": ["<file:line of a use>"], "sameAs": "<id or file:line it copies, for duplicate>", "note": "<why, for digression, exception or dead>"${view ? ', "shown": "<file:line of the UI view that shows it, or no>", "notShown": ["<each variant the UI view leaves out>"]' : ''}}
\`\`\`
${view ? `\nThe UI view is \`${view}\` and the files it imports: \`shown\` says where it shows the item, and \`notShown\` lists every\nvariant it does not show. A variant counts as shown only when the view draws it, not when it only names it.\n` : ''}
- **ok**: part of the system as it should be.
- **variant**: a mode, size, state or tone of something else; list them all in \`variants\`.
- **digression**: a value or a piece made by hand where the system has one (say which in \`note\`).
- **duplicate**: the same piece as another; name it in \`sameAs\`.
- **exception**: made by hand for a reason that holds (say it in \`note\`).
- **dead**: defined and never used (say how you checked in \`note\`).

Then one line for each piece of UI in these files that no item names, so the census can learn it: a function that
returns or builds markup, a map or list of looks (tones, sizes, states, icons), a picture. A constant, a key, a timer
or a helper that builds no markup is not UI: leave it out.

\`\`\`json
{"missed": "<file:line>", "what": "<what it is>"}
\`\`\`
`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [input, outDir, ...rest] = process.argv.slice(2);
  const text = (name) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
  const option = (name, fallback) => (text(name) === undefined ? fallback : Number(text(name)));
  const inventory = JSON.parse(readFileSync(input, 'utf8'));
  const result = shard(inventory, {
    perShard: option('--per', 40),
    maxLines: option('--lines', 1500),
    budget: option('--budget', Infinity),
  });
  mkdirSync(outDir, { recursive: true });
  for (const one of result.shards) {
    writeFileSync(path.join(outDir, `${one.id}.md`), briefOf(one, inventory, text('--view')));
  }
  writeFileSync(path.join(outDir, 'shards.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(
    JSON.stringify({
      explorers: result.shards.length,
      uncovered: result.uncovered.length,
      items: inventory.items.length,
    }),
  );
}
