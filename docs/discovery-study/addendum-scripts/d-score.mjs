import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { S } from './heldset.mjs';

const D = `${S}/heldD`;
process.env.DISCOVERY_DATA = D;
const H = 'file:///C:/Users/Khalil/Documents/repos/delamain/docs/discovery-study/harness';
const { armScore, repoScore } = await import(`${H}/score.mjs`);
const T = await import(`${H}/tally.mjs`);

const PICK = { passport: 'tier1@low', ui: 'tier1@low' };
const KEY = { passport: 'kind', ui: 'stack' };
const ARMS = ['tier1', 'tier2', 'tier1@low'];
const read = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
const repos = readdirSync(`${D}/clones`, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

const tQuantile = (p, df) => {
  const z = p === 0.9 ? 1.2815515655 : 1.6448536270;
  const g1 = (z ** 3 + z) / 4;
  const g2 = (5 * z ** 5 + 16 * z ** 3 + 3 * z) / 96;
  const g3 = (3 * z ** 7 + 19 * z ** 5 + 17 * z ** 3 - 15 * z) / 384;
  return z + g1 / df + g2 / df ** 2 + g3 / df ** 3;
};

const lines = ['# D: confirmation, raw', ''];
const report = { claims: {}, arch: null };
for (const axis of ['passport', 'ui']) {
  const per = {};
  for (const arm of ARMS) {
    per[arm] = {};
    for (const repo of repos) {
      const run = read(path.join(D, 'runs', axis, `${repo}--${arm}--1.json`));
      if (!run) continue;
      const truth = T.truthOf(repo);
      const raw = repoScore(axis, run.answer ?? undefined, truth[axis], { root: path.join(D, 'clones', repo), judged: {} });
      per[arm][repo] = { raw, costUsd: run.costUsd ?? 0, seconds: run.seconds ?? 0, status: run.status };
    }
  }
  const common = repos.filter((repo) => ARMS.every((arm) => per[arm][repo]));
  const table = {};
  for (const arm of ARMS) {
    const s = armScore(common.map((repo) => per[arm][repo].raw));
    const cost = common.reduce((t, repo) => t + per[arm][repo].costUsd, 0) / common.length;
    table[arm] = { ...s, costPerRepo: cost, pass: Boolean(s && s.mean >= 0.9 && s.under <= 0.1 && (s.fields[KEY[axis]] ?? 0) >= 0.9) };
  }
  const paired = common.filter((repo) => per[PICK[axis]][repo].raw?.mean != null && per.tier2[repo].raw?.mean != null);
  const diffs = paired.map((repo) => per[PICK[axis]][repo].raw.mean - per.tier2[repo].raw.mean);
  const n = diffs.length;
  const md = diffs.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(diffs.reduce((a, b) => a + (b - md) ** 2, 0) / (n - 1));
  const lower = md - tQuantile(0.9, n - 1) * (sd / Math.sqrt(n));
  const under = (arm) => Math.round(table[arm].under * table[arm].n);
  const ni = { n, meanDiff: md, lower90: lower, pickUnder: under(PICK[axis]), tier2Under: under('tier2'), holds: lower > -0.05 && under(PICK[axis]) <= under('tier2') + 1 };
  report.claims[axis] = { pick: PICK[axis], common, table, nonInferiority: ni, perRepo: Object.fromEntries(common.map((repo) => [repo, Object.fromEntries(ARMS.map((arm) => [arm, per[arm][repo].raw?.mean ?? null]))])) };
  lines.push(`## ${axis} (${common.length} repos with all three arms; ${table[PICK[axis]]?.n ?? 0} scored)`, '');
  lines.push('| Arm | Mean | Under 0.70 | Key field | $/repo | Pass |', '| --- | ---: | ---: | ---: | ---: | --- |');
  for (const arm of ARMS) {
    const s = table[arm];
    lines.push(`| ${arm}${arm === PICK[axis] ? ' (pick)' : ''} | ${s.mean.toFixed(3)} | ${under(arm)}/${s.n} | ${(s.fields[KEY[axis]] ?? 0).toFixed(2)} | ${s.costPerRepo.toFixed(4)} | ${s.pass ? 'yes' : 'no'} |`);
  }
  lines.push('', `Primary: the pick ${table[PICK[axis]].pass ? 'passes' : 'does not pass'}. Field means: ${Object.entries(table[PICK[axis]].fields).map(([f, v]) => `${f} ${v.toFixed(2)}`).join(', ')}.`);
  lines.push(`Secondary, against tier2 (${n} paired repos): mean difference ${md.toFixed(3)}, one-sided 90% lower bound ${lower.toFixed(3)} (margin -0.05); under 0.70 ${ni.pickUnder} vs ${ni.tier2Under} (allowed ${ni.tier2Under + 1}). Non-inferiority ${ni.holds ? 'holds' : 'fails'}.`, '');
}

const maps = await T.mapTable(repos, { judge: false });
const dm = T.decideMaps(maps.rows, [], repos);
report.arch = { table: dm.table, pick: 'tier1' };
lines.push('## arch', '', '| Arm | Gate | Gate 2% | Entry | Outside | Gone | $ total | Pass |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
for (const [tier, s] of Object.entries(dm.table)) {
  const pass = s.gate >= 0.9 && s.entry >= 0.9 && s.outside >= 0.8;
  lines.push(`| ${tier}${tier === 'tier1' ? ' (pick)' : ''} | ${s.gate?.toFixed(2)} | ${s.gateTwo?.toFixed(2)} | ${s.entry?.toFixed(2)} | ${s.outside?.toFixed(2)} | ${s.gone} | ${s.cost.toFixed(2)} | ${pass ? 'yes' : 'no'} |`);
}
writeFileSync(`${S}/d-score.md`, `${lines.join('\n')}\n`);
writeFileSync(`${S}/d-score.json`, JSON.stringify(report, null, 1));
console.log(lines.join('\n'));
