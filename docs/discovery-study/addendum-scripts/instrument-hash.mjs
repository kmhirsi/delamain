import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const R = 'C:/Users/Khalil/Documents/repos/delamain';
const S = 'C:/Users/Khalil/AppData/Local/Temp/claude/s/483015285556/scratchpad';
const files = [
  `${R}/docs/discovery-study/codebook.md`,
  `${R}/docs/discovery-study/addendum-swarm.md`,
  ...readdirSync(`${R}/docs/discovery-study/harness`).map((f) => `${R}/docs/discovery-study/harness/${f}`),
  ...['swarm-score.mjs', 'effort-arm.mjs', 'map-effort.mjs', 'story-arm.mjs', 'heldset.mjs', 'claims-run.mjs', 'arch-run.mjs', 'story-run.mjs', 'd-run.mjs', 'check-truth.mjs'].map((f) => `${S}/${f}`),
];
const rows = files.map((f) => ({ file: f.startsWith(R) ? path.relative(R, f).replaceAll('\\', '/') : `scratchpad/${path.basename(f)}`, sha256: createHash('sha256').update(readFileSync(f)).digest('hex') }));
console.log(rows.map((r) => `| \`${r.file}\` | \`${r.sha256.slice(0, 16)}\` |`).join('\n'));
