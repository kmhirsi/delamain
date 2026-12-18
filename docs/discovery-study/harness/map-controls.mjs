import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { dataDir } from './arms.mjs';
import { judgeMaps, shaOrder } from './judge.mjs';
import { mapScore, trackedOf } from './score.mjs';

const STUDY = path.resolve(import.meta.dirname, '..');
const read = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
const cloneOf = (repo) => path.join(dataDir(), 'clones', repo);
const tier3Of = (repo) => read(path.join(dataDir(), 'runs', 'arch', `${repo}--tier3--1.json`))?.map ?? null;
const listOf = (value) => (Array.isArray(value) ? value : [value]);
const AREA = /^- \*\*/u;
const PATH = /`([^`\n]+)`/gu;

function sections(lines) {
  let part = null;
  return lines.map((line) => {
    const heading = /^##\s+(.*?)\s*$/u.exec(line);
    if (heading) {
      part = heading[1];
    }
    return part;
  });
}

export function movePaths(text, share, seed) {
  const lines = text.split(/\r?\n/u);
  const partOf = sections(lines);
  const areas = lines
    .map((line, at) => ({ line, at, part: partOf[at] }))
    .filter((one) => AREA.test(one.line) && one.part && !/^outside$/iu.test(one.part));
  const spans = areas.flatMap((area) => [...area.line.matchAll(PATH)].map((hit) => ({ span: hit[0], area })));
  const count = Math.ceil(spans.length * share);
  const chosen = shaOrder(
    spans.map((one) => `${one.area.at}:${one.span}`),
    seed,
  ).slice(0, count);
  const parts = [...new Set(areas.map((one) => one.part))];
  for (const [index, name] of chosen.entries()) {
    const [at, ...rest] = name.split(':');
    const span = rest.join(':');
    const from = areas.find((one) => one.at === Number(at));
    const otherParts = parts.filter((one) => one !== from.part);
    if (otherParts.length === 0) {
      continue;
    }
    const target = areas.find((one) => one.part === otherParts[index % otherParts.length]);
    lines[from.at] = lines[from.at].replace(` ${span}`, '').replace(span, '');
    lines[target.at] = `${lines[target.at]} ${span}`;
  }
  return { text: lines.join('\n'), moved: chosen.length, of: spans.length };
}

export function folderMap(tracked) {
  const tops = [...new Set(tracked.filter((one) => one.includes('/')).map((one) => one.split('/')[0]))].sort();
  const loose = tracked.filter((one) => !one.includes('/'));
  const parts = tops.map((top) => {
    const files = tracked.filter((one) => one.startsWith(`${top}/`));
    return `## ${top}\n\n- **${top}**: the files under ${top}/. ${files.map((one) => `\`${one}\``).join(' ')}`;
  });
  const root = `## Root files\n\n- **Root files**: the files at the top. ${loose.map((one) => `\`${one}\``).join(' ')}`;
  return ['# Map', '', 'One part per top-level folder.', '', ...parts, '', root, ''].join('\n');
}

export function degradeEntry(text, entries) {
  const names = entries.flatMap(listOf);
  let out = text;
  const moved = [];
  for (const name of names) {
    const span = `\`${name}\``;
    if (out.includes(span)) {
      out = out.split(` ${span}`).join('').split(span).join('');
      moved.push(span);
    }
  }
  return `${out.trimEnd()}\n\n## Other files\n\nTier: middle\n\n- **Loose files**: files kept apart. ${moved.join(' ')}\n`;
}

export function degradeInvented(text) {
  const lines = text.split(/\r?\n/u);
  const at = lines.findIndex((line) => AREA.test(line));
  lines[at] = `${lines[at]} \`src/core/engine.ts\` \`lib/registry/index.js\` \`internal/bootstrap/main.go\``;
  return lines.join('\n');
}

export function degradeOutside(text) {
  const lines = text.split(/\r?\n/u);
  const out = [];
  let depth = 0;
  for (const line of lines) {
    const heading = /^(#+)\s+(.*?)\s*$/u.exec(line);
    if (heading) {
      if (depth > 0 && heading[1].length <= depth) {
        depth = 0;
      }
      out.push(line);
      if (/^outside$/iu.test(heading[2])) {
        depth = heading[1].length;
        out.push('', '- Services: the outside services and tools the code calls.');
      }
      continue;
    }
    if (depth === 0) {
      out.push(line);
    }
  }
  return out.join('\n');
}

const fails = (scored) => ({
  gate: !scored.gate,
  entry: scored.entry !== null && scored.entry < 0.9,
  outside: scored.outside !== null && scored.outside < 0.8,
});

export function scorerControl(repos) {
  const rows = [];
  for (const repo of repos) {
    const text = tier3Of(repo);
    if (!text) {
      rows.push({ repo, missing: true });
      continue;
    }
    const truth = read(path.join(STUDY, 'truth', `${repo}.json`)).arch;
    const tracked = trackedOf(cloneOf(repo));
    const intact = mapScore(text, tracked, truth);
    const cases = {
      entry: degradeEntry(text, truth.entries),
      invented: degradeInvented(text),
      outside: degradeOutside(text),
    };
    const caught = Object.fromEntries(
      Object.entries(cases).map(([name, degraded]) => {
        const scored = mapScore(degraded, tracked, truth);
        const metric = { entry: 'entry', invented: 'gate', outside: 'outside' }[name];
        const applies = metric === 'gate' || intact[metric] !== null;
        return [name, { applies, caught: applies ? fails(scored)[metric] : null, scored }];
      }),
    );
    rows.push({ repo, intact, caught });
  }
  return rows;
}

export async function judgeControls(repos) {
  const order = shaOrder(repos.filter((repo) => tier3Of(repo)));
  const plan = [
    { repo: order[0], kind: 'moved' },
    { repo: order[1], kind: 'moved' },
    { repo: order[0], kind: 'folders' },
  ];
  const rows = [];
  for (const one of plan) {
    const intact = tier3Of(one.repo);
    const worse =
      one.kind === 'moved'
        ? movePaths(intact, 0.2, `control${one.repo}`).text
        : folderMap(trackedOf(cloneOf(one.repo)));
    const verdict = await judgeMaps({ root: cloneOf(one.repo), left: intact, right: worse });
    rows.push({
      ...one,
      orders: verdict.orders.map((order) => order.answer?.better),
      right: verdict.winner === 'left',
      cost: verdict.costUsd,
    });
    console.log(`${one.kind} ${one.repo}: orders ${rows.at(-1).orders.join(',')} right ${rows.at(-1).right}`);
  }
  return rows;
}
