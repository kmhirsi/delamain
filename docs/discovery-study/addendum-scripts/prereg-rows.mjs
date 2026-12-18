import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { heldRepos, S } from './heldset.mjs';

const H = 'file:///C:/Users/Khalil/Documents/repos/delamain/docs/discovery-study/harness';
const { repoScore } = await import(`${H}/score.mjs`);
const { truthOf } = await import(`${H}/tally.mjs`);

const read = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
const ARMS = ['script', 'tier1', 'tier2', 'tier3', 'tier1@low', 'tier2@low', 'tier2@medium'];
const T90 = (df) => {
  const z = 1.6448536270;
  return z + (z ** 3 + z) / 4 / df + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / 96 / df ** 2;
};
const stats = (xs) => {
  const n = xs.length;
  const m = xs.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1));
  const h = T90(n - 1) * (sd / Math.sqrt(n));
  return { n, mean: m, lo: m - h, hi: m + h, under: xs.filter((x) => x < 0.7).length };
};

const out = ['# Prereg report rows, A ∪ B ∪ C, raw', '', 'Two-sided 90% t intervals on the repo means.', ''];
for (const [axis, variants] of [
  ['passport', [['all fields', {}], ['without languages', { omit: ['languages'] }]]],
  ['ui', [['all fields', {}]]],
]) {
  for (const [label, opt] of variants) {
    out.push(`## ${axis}, ${label}`, '', '| Arm | n | Mean | 90% interval | Crosses 0.90 | Under 0.70 |', '| --- | ---: | ---: | --- | --- | ---: |');
    for (const arm of ARMS) {
      const xs = [];
      for (const r of heldRepos()) {
        const run = read(path.join(r.data, 'runs', axis, `${r.repo}--${arm}--1.json`));
        if (!run) continue;
        const whole = truthOf(r.repo)[axis];
        const s = repoScore(axis, run.answer ?? undefined, whole, { root: path.join(r.data, 'clones', r.repo), judged: {}, ...opt });
        if (s?.mean != null) xs.push(s.mean);
      }
      if (xs.length < 2) continue;
      const s = stats(xs);
      out.push(`| ${arm} | ${s.n} | ${s.mean.toFixed(3)} | ${s.lo.toFixed(3)} to ${s.hi.toFixed(3)} | ${s.lo < 0.9 && s.hi >= 0.9 ? 'yes' : 'no'} | ${s.under} |`);
    }
    out.push('');
  }
}
writeFileSync(`${S}/prereg-rows.md`, out.join('\n'));
console.log(out.join('\n'));
