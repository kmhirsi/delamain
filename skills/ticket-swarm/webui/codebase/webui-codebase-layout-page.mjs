#!/usr/bin/env node
// A static page of the world of the Codebase view (SPEC 5.10), so the owner can look at the layout of a repo before
// any canvas exists: `node skills/ticket-swarm/webui/codebase/webui-codebase-layout-page.mjs --out <file> [--root <repo>]`.
// It writes one HTML file with the world as SVG, in the dark and the light theme (`#light` or `#dark` picks one).
// The world is fitted to the width and height of the window; the head is folded in a corner over it.
// The snapshot is that of HEAD of the repo (this repo by default).
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { architectureOf } from '../../health/architecture/architecture.mjs';
import { execFile } from '../../health/index.mjs';
import {
  CHAR_W,
  NAME_SIZE,
  PIN_R,
  PURPOSE_SIZE,
  STATE_SIZE,
  TAG_W,
  layoutWorld,
} from '../v2/views/codebase/codebase-layout.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..', '..');

const esc = (text) =>
  String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const n = (value) => Math.round(value * 10) / 10;
const fit = (text, width, size) => {
  const room = Math.floor(width / (size * CHAR_W));
  const value = String(text ?? '');
  return value.length <= room ? value : room > 2 ? `${value.slice(0, room - 1)}…` : '';
};
const box = (r, cls, extra = '') =>
  `<rect class="${cls}" x="${n(r.x)}" y="${n(r.y)}" width="${n(r.width)}" height="${n(r.height)}"${extra}/>`;
const text = (x, y, value, cls) => `<text class="${cls}" x="${n(x)}" y="${n(y)}">${esc(value)}</text>`;
const line = (points, cls) =>
  `<polyline class="${cls}" points="${points.map((p) => `${n(p.x)},${n(p.y)}`).join(' ')}"/>`;

/** The interface line of a part head (SPEC 5.10). */
function interfaceLine(part, snapshot) {
  const face = (snapshot.interfaces ?? []).find((one) => one.part === part.name);
  if (!face) {
    return '';
  }
  if (face.hasInterface) {
    const around = (face.around ?? []).reduce((sum, use) => sum + (use.uses ?? 0), 0);
    return `Interface · ${face.names.length} names · ${face.reliedOnBy.length} parts rely on it · ${around} around it`;
  }
  if (face.top) {
    return 'The top: no part uses it';
  }
  const files = part.areas.reduce((sum, area) => sum + area.files.length, 0);
  return `No interface · ${(face.reached ?? []).length} of ${files} files are used from outside`;
}

/** The words of `value` in at most `count` lines of `width` at `size`, the last cut with an ellipsis. */
function wrap(value, width, size, count) {
  const room = Math.max(1, Math.floor(width / (size * CHAR_W)));
  const lines = [];
  let row = '';
  for (const word of String(value ?? '')
    .split(/\s+/)
    .filter(Boolean)) {
    if (!row || row.length + 1 + word.length <= room) {
      row = row ? `${row} ${word}` : word;
      continue;
    }
    lines.push(row);
    row = word;
    if (lines.length === count) {
      break;
    }
  }
  if (row && lines.length < count) {
    lines.push(row);
  } else if (row && lines.length === count) {
    lines[count - 1] = `${lines[count - 1].slice(0, room - 1)}…`;
  }
  return lines.map((one) => fit(one, width, size));
}

function partSvg(part, snapshot) {
  const out = [];
  const r = part.rect;
  const cls = `part${part.front ? ' front' : ''}${part.base ? ' base' : ''}${part.stray ? ' stray' : ''}`;
  out.push(box(r, cls, ' rx="10"'));
  if (!part.hasInterface && !part.front && !part.stray) {
    const edge = part.base
      ? [
          { x: r.x + 10, y: r.y },
          { x: r.x + r.width - 10, y: r.y },
        ]
      : [
          { x: r.x, y: r.y + part.head },
          { x: r.x, y: r.y + r.height - 10 },
        ];
    out.push(line(edge, 'no-face'));
  }
  const size = part.title.size;
  const files = part.areas.reduce((sum, area) => sum + area.files.length, 0);
  // The layout makes each part wide enough for its name and its state in full.
  out.push(text(r.x + 10, r.y + size + 4, part.name, 'part-name'));
  if (part.stray) {
    const rest = `${files} files that no area of the map holds`;
    out.push(
      text(
        r.x + 22 + part.name.length * size * CHAR_W,
        r.y + size + 4,
        fit(rest, r.width - 40 - part.name.length * size * CHAR_W, 12),
        'part-face',
      ),
    );
  } else {
    if (part.state) {
      out.push(text(r.x + r.width - 10, r.y + size + 2, part.state, 'part-state'));
    }
    // The lines under the name keep clear of a column of tags that starts beside them.
    const beside = part.tags.some((tag) => tag.side !== 'top' && tag.rect.y < r.y + part.head);
    const column = beside ? TAG_W / 2 + 4 : 0;
    const x = r.x + 10 + (part.side === 'left' ? column : 0);
    const width = r.width - 20 - column;
    wrap(part.purpose, width, PURPOSE_SIZE, 2).forEach((one, at) => {
      out.push(text(x, r.y + 48 + size - NAME_SIZE + at * 16, one, 'part-purpose'));
    });
    out.push(text(x, r.y + part.head - 8, fit(interfaceLine(part, snapshot), width, 12), 'part-face'));
  }
  for (const area of part.areas) {
    for (const file of area.files) {
      const fileCls = `file${file.interface ? ' face-file' : ''}${file.around ? ' around-file' : ''}`;
      out.push(box(file.rect, fileCls, `><title>${esc(`${file.path} · ${file.lines} lines`)}</title></rect`));
      if (file.rect.width > 48 && file.rect.height > 26) {
        const name = file.path.split('/').at(-1);
        out.push(
          text(file.rect.x + 3, file.rect.y + file.rect.height - 4, fit(name, file.rect.width - 6, 8), 'file-name'),
        );
      }
    }
    out.push(box(area.rect, 'area'));
    if (area.rect.width > 40 && area.rect.height > 16) {
      const label = fit(area.name, area.rect.width - 8, 10);
      out.push(box({ x: area.rect.x + 2, y: area.rect.y + 2, width: label.length * 5.9 + 8, height: 14 }, 'area-tag'));
      out.push(text(area.rect.x + 6, area.rect.y + 12.5, label, 'area-name'));
    }
  }
  for (const tag of part.tags) {
    out.push(box(tag.rect, `tag${tag.used ? '' : ' unused'}`, ' rx="4"'));
    out.push(
      text(tag.rect.x + 4, tag.rect.y + tag.rect.height / 2 + 2.4, fit(tag.name, tag.rect.width - 6, 7), 'tag-name'),
    );
  }
  return out.join('');
}

/**
 * The HTML page of `world`, the layout of `snapshot`, with the dark and the light theme.
 * @param {ReturnType<typeof layoutWorld>} world
 * @param {object} snapshot
 * @param {{ title?: string }} [opts]
 */
export function layoutPage(world, snapshot, { title = 'Codebase' } = {}) {
  const svg = [];
  const files = world.parts.reduce(
    (sum, part) => sum + part.areas.reduce((acc, area) => acc + area.files.length, 0),
    0,
  );
  const lines = world.parts.reduce((sum, part) => sum + part.lines, 0);
  const head = `${world.parts.length} parts · ${files} files · ${lines.toLocaleString('en-US')} lines · ${world.stories.length} stories`;
  if (world.front) {
    svg.push(
      line(
        [
          { x: world.front.x, y: 8 },
          { x: world.front.x, y: world.height - 8 },
        ],
        'divider',
      ),
    );
    svg.push(text(world.front.x - 12, 24, 'Front: what the user touches', 'caption end'));
    svg.push(text(world.front.x + 12, 24, 'Plumbing: hidden from the user', 'caption'));
  }
  svg.push(box(world.user, 'user', ' rx="12"'));
  svg.push(text(world.user.x + 12, world.user.y + 26 + world.nameSize - NAME_SIZE, 'The user', 'part-name'));
  for (const caption of world.captions ?? []) {
    svg.push(text(caption.point.x, caption.point.y + 4, caption.text, 'group'));
  }
  for (const story of world.stories) {
    svg.push(box(story.rect, `story${story.hasPath ? '' : ' no-path'}`, ' rx="5"'));
    svg.push(text(story.rect.x + 8, story.rect.y + 15, fit(story.name, story.rect.width - 14, 11), 'story-name'));
  }
  for (const part of world.parts) {
    svg.push(partSvg(part, snapshot));
  }
  for (const wire of world.wires) {
    const near = wire.near ? '' : ' far';
    const what = wire.name ? `${wire.name} from ${wire.file}` : wire.file;
    svg.push(
      `<g class="wire ${wire.kind}${near}"><title>${esc(`${wire.from} takes ${what} in ${wire.uses} places (${wire.kind})`)}</title>${line(wire.path, 'wire-line')}</g>`,
    );
  }
  for (const [id, story] of Object.entries(world.storyPaths)) {
    if (story.path.length > 0) {
      svg.push(`<g class="story-path" data-story="${esc(id)}">${line(story.path, 'story-line')}`);
      for (const mark of story.marks) {
        svg.push(
          `<circle class="mark${mark.clear ? '' : ' unclear'}" cx="${n(mark.point.x)}" cy="${n(mark.point.y)}" r="7"/>`,
        );
        svg.push(text(mark.point.x, mark.point.y + 3.5, mark.n, 'mark-n'));
      }
      svg.push('</g>');
    }
  }
  for (const pin of world.pins) {
    const severity = pin.finding.severity ?? 'warning';
    svg.push(
      `<g class="pin ${esc(severity)}"><title>${esc((pin.findings ?? [pin.finding]).map((one) => one.text).join('\n'))}</title><circle cx="${n(pin.point.x)}" cy="${n(pin.point.y)}" r="${PIN_R}"/>${text(pin.point.x, pin.point.y + 3, pin.n, 'pin-n')}</g>`,
    );
  }
  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<style>
:root { color-scheme: dark; --bg:#0f1115; --fg:#e6e8ee; --muted:#9aa1ad; --part:#171a21; --part-edge:#3a404c;
  --file:#232834; --file-edge:#0f1115; --area-edge:#5b6372; --tag:#1f3550; --tag-edge:#5aa2ff; --blue:#5aa2ff;
  --amber:#f2b442; --red:#ff5d5d; --grey:#8a93a3; --user:#1b2230; }
[data-theme="light"] { color-scheme: light; --bg:#f6f7f9; --fg:#1b1f27; --muted:#5d6573; --part:#ffffff;
  --part-edge:#c9ced8; --file:#e7eaf0; --file-edge:#ffffff; --area-edge:#8d95a4; --tag:#e5f0ff; --tag-edge:#2f6fdb;
  --blue:#2f6fdb; --amber:#c27c00; --red:#d42f2f; --grey:#7c8594; --user:#eef2f8; }
body { margin:0; background:var(--bg); color:var(--fg); font:13px system-ui, sans-serif; }
header { position:fixed; left:8px; bottom:8px; max-width:220px; padding:6px 10px; background:var(--part);
  border:1px solid var(--part-edge); border-radius:8px; }
header summary { cursor:pointer; } header details > :not(summary) { display:block; margin-top:6px; }
header b { font-size:15px; } header span { color:var(--muted); } header a { color:var(--blue); margin-right:8px; }
svg { display:block; width:100vw; height:100vh; }
.actual svg { width:${n(world.width)}px; height:${n(world.height)}px; }
text { fill:var(--fg); } .end { text-anchor:end; }
.part { fill:var(--part); stroke:var(--part-edge); stroke-width:1.5; } .part.base { stroke-dasharray:none; }
.part-name { font-size:${world.nameSize}px; font-weight:600; } .part-state { font-size:${STATE_SIZE}px; fill:var(--muted); text-anchor:end; }
.part-purpose { font-size:13px; fill:var(--muted); } .part-face { font-size:12px; fill:var(--muted); }
.part.stray { stroke-dasharray:6 4; }
.no-face { fill:none; stroke:var(--amber); stroke-width:3; stroke-dasharray:6 4; }
.file { fill:var(--file); stroke:var(--file-edge); stroke-width:0.8; }
.face-file { stroke:var(--blue); stroke-width:1.5; } .around-file { stroke:var(--amber); stroke-width:1.5; }
.file-name { font-size:8px; fill:var(--muted); }
.area { fill:none; stroke:var(--area-edge); stroke-width:1.5; }
.area-tag { fill:var(--part); opacity:0.85; } .area-name { font-size:10px; font-weight:600; }
.tag { fill:var(--tag); stroke:var(--tag-edge); } .tag.unused { stroke:var(--amber); stroke-dasharray:4 3; }
.tag-name { font-size:7px; }
.user { fill:var(--user); stroke:var(--blue); stroke-width:1.5; }
.group { font-size:11px; fill:var(--muted); font-weight:600; }
.story { fill:var(--tag); stroke:var(--tag-edge); } .story.no-path { fill:none; stroke:var(--amber); stroke-dasharray:4 3; }
.story-name { font-size:11px; }
.divider { stroke:var(--muted); stroke-dasharray:8 6; } .caption { font-size:12px; fill:var(--muted); }
.far, .story-path { display:none; } .all-wires .far, .stories .story-path { display:inline; }
.wire-line { fill:none; stroke-width:1.2; opacity:0.75; }
.through .wire-line { stroke:var(--grey); } .around .wire-line { stroke:var(--amber); }
.no-interface .wire-line { stroke:var(--amber); stroke-dasharray:5 4; opacity:0.45; }
.forbidden .wire-line { stroke:var(--red); stroke-width:2; }
.story-line { fill:none; stroke:var(--blue); stroke-width:2; opacity:0.85; }
.mark { fill:var(--blue); } .mark.unclear { fill:var(--amber); }
.mark-n, .pin-n { font-size:8px; text-anchor:middle; fill:#fff; font-weight:700; }
.pin circle { stroke:var(--bg); stroke-width:1.5; } .pin.error circle { fill:var(--red); }
.pin.warning circle { fill:var(--amber); } .pin.info circle { fill:var(--blue); }
</style>
</head>
<body>
<header><details><summary>Codebase</summary><b>${esc(title)}</b><span>${esc(head)}</span>
<nav><a href="#dark">Dark</a><a href="#light">Light</a><a href="#actual" id="size">Actual size</a></nav>
<label><input type="checkbox" data-show="all-wires"> All wires (only those between neighbours by default)</label>
<label><input type="checkbox" data-show="stories"> Story paths</label></details></header>
<svg viewBox="0 0 ${n(world.width)} ${n(world.height)}" width="${n(world.width)}" height="${n(world.height)}" xmlns="http://www.w3.org/2000/svg">
${svg.join('\n')}
</svg>
<script>
const apply = () => {
  const hash = location.hash.slice(1);
  if (hash === 'light' || hash === 'dark') document.documentElement.dataset.theme = hash;
  else if (!hash && matchMedia('(prefers-color-scheme: light)').matches) document.documentElement.dataset.theme = 'light';
  if (hash === 'actual') document.body.classList.toggle('actual');
};
addEventListener('hashchange', apply);
for (const box of document.querySelectorAll('[data-show]')) {
  box.addEventListener('change', () => document.body.classList.toggle(box.dataset.show, box.checked));
}
apply();
</script>
</body>
</html>
`;
}

/** Writes the page of the repo `root` at its HEAD to `out`. */
export async function writeLayoutPage({ root = REPO, out }) {
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const snapshot = await architectureOf(root, { exec: execFile, sha });
  const world = layoutWorld(snapshot);
  writeFileSync(
    out,
    layoutPage(world, snapshot, { title: `Codebase of ${path.basename(root)} at ${sha.slice(0, 7)}` }),
  );
  return { world, snapshot };
}

const argOf = (argv, name) => {
  const at = argv.indexOf(name);
  return at >= 0 ? argv[at + 1] : undefined;
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = argOf(process.argv, '--out');
  if (!out) {
    console.error(
      'Usage: node skills/ticket-swarm/webui/codebase/webui-codebase-layout-page.mjs --out <file> [--root <repo>]',
    );
    process.exit(2);
  }
  const root = path.resolve(argOf(process.argv, '--root') ?? REPO);
  const { world } = await writeLayoutPage({ root, out: path.resolve(out) });
  console.log(`Wrote ${out}: ${world.parts.length} parts, ${world.wires.length} wires, ${world.pins.length} pins.`);
}
