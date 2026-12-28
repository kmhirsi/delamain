#!/usr/bin/env node
import '../../../update-gh-board/path-only.mjs';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { architectureOf } from '../../health/architecture-record.mjs';
import { execFile } from '../../health/index.mjs';
import { CHAR_W, PIN_R, layoutWorld } from '../v2/views/codebase/codebase-layout.mjs';
import { shellTokens } from '../v2/shell/tokens.mjs';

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

function partSvg(part, limit) {
  const out = [];
  const cls = `part${part.stray ? ' stray' : ''}`;
  out.push(box(part.body, cls, ' rx="10"'));
  if (part.faceless && !part.base) {
    out.push(
      line(
        [
          { x: part.body.x, y: part.body.y },
          { x: part.body.x, y: part.body.y + part.body.height },
        ],
        'no-face',
      ),
    );
  }
  const wide = part.title.text.length * part.title.size * CHAR_W;
  out.push(text(Math.min(part.body.x + 6, limit - wide - 4), part.title.base, part.title.text, 'part-name'));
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

export function layoutPage(world, { title = 'Codebase' } = {}) {
  const svg = [];
  const files = world.parts.reduce(
    (sum, part) => sum + part.areas.reduce((acc, area) => acc + area.files.length, 0),
    0,
  );
  const lines = world.parts.reduce((sum, part) => sum + part.lines, 0);
  const head = `${world.parts.length} parts · ${files} files · ${lines.toLocaleString('en-US')} lines · ${world.stories.length} stories`;
  svg.push(box(world.user, 'user', ' rx="12"'));
  svg.push(text(world.user.x + 12, world.user.y + world.nameSize + 4, 'The user', 'part-name'));
  for (const caption of world.captions ?? []) {
    svg.push(text(caption.point.x, caption.point.y + 4, caption.text, 'group'));
  }
  for (const story of world.stories) {
    svg.push(box(story.rect, `story${story.hasPath ? '' : ' no-path'}`, ' rx="5"'));
    svg.push(text(story.rect.x + 8, story.rect.y + 15, fit(story.name, story.rect.width - 14, 11), 'story-name'));
  }
  for (const part of world.parts) {
    svg.push(partSvg(part, world.width));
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
${shellTokens()}
body { --file:color-mix(in srgb, var(--line) 60%, var(--panel)); --area-edge:var(--faint);
  --tag:color-mix(in srgb, var(--blue) 24%, var(--panel)); --name:${world.nameSize}px;
  --area:10px; --story:11px; --file-size:8px; --tag-size:7px;
  margin:0; background:var(--canvas); color:var(--text); font:var(--text-body) var(--ui); }
header { position:fixed; left:var(--space-2); bottom:var(--space-2); max-width:220px; padding:var(--space-1) var(--space-3);
  background:var(--panel); border:1px solid var(--line); border-radius:var(--radius-node); box-shadow:var(--shadow-float); }
header summary { cursor:pointer; } header details > :not(summary) { display:block; margin-top:var(--space-1); }
header b { font-size:var(--text-title); } header span { color:var(--muted); }
header a { color:var(--blue); margin-right:var(--space-2); }
svg { display:block; width:100vw; height:100vh; }
.actual svg { width:${n(world.width)}px; height:${n(world.height)}px; }
text { fill:var(--text); }
.part { fill:var(--panel); stroke:var(--line); stroke-width:1.5; }
.part-name { font-size:var(--name); font-weight:600; }
.part.stray { stroke:var(--amber); stroke-dasharray:6 4; }
.no-face { fill:none; stroke:var(--amber); stroke-width:3; stroke-dasharray:6 4; }
.file { fill:var(--file); stroke:var(--panel); stroke-width:0.8; }
.face-file { stroke:var(--blue); stroke-width:1.5; } .around-file { stroke:var(--amber); stroke-width:1.5; }
.file-name { font-size:var(--file-size); fill:var(--muted); }
.area { fill:none; stroke:var(--area-edge); stroke-width:1.5; }
.area-tag { fill:var(--panel); opacity:0.85; } .area-name { font-size:var(--area); font-weight:600; }
.tag { fill:var(--tag); stroke:var(--blue); } .tag.unused { stroke:var(--amber); stroke-dasharray:4 3; }
.tag-name { font-size:var(--tag-size); }
.user { fill:var(--raised); stroke:var(--blue); stroke-width:1.5; }
.group { font-size:var(--story); fill:var(--muted); font-weight:600; }
.story { fill:var(--tag); stroke:var(--blue); } .story.no-path { fill:none; stroke:var(--amber); stroke-dasharray:4 3; }
.story-name { font-size:var(--story); }
.far, .story-path { display:none; } .all-wires .far, .stories .story-path { display:inline; }
.wire-line { fill:none; stroke-width:1.2; opacity:0.75; }
.through .wire-line { stroke:var(--grey); } .around .wire-line { stroke:var(--amber); }
.no-interface .wire-line { stroke:var(--amber); stroke-dasharray:5 4; opacity:0.45; }
.forbidden .wire-line { stroke:var(--red); stroke-width:2; }
.story-line { fill:none; stroke:var(--blue); stroke-width:2; opacity:0.85; }
.mark { fill:var(--blue); } .mark.unclear { fill:var(--amber); }
.mark-n, .pin-n { font-size:var(--file-size); text-anchor:middle; fill:var(--on-solid); font-weight:700; }
.pin circle { stroke:var(--canvas); stroke-width:1.5; } .pin.error circle { fill:var(--red); }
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

export async function writeLayoutPage({ root = REPO, out }) {
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const snapshot = await architectureOf(root, { exec: execFile, sha });
  const world = layoutWorld(snapshot);
  writeFileSync(out, layoutPage(world, { title: `Codebase of ${path.basename(root)} at ${sha.slice(0, 7)}` }));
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
