import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { S, sha } from './heldset.mjs';

const D = `${S}/heldD`;
process.env.DISCOVERY_DATA = D;
const { mapArm, modelArm } = await import('file:///C:/Users/Khalil/Documents/repos/delamain/docs/discovery-study/harness/arms.mjs');
const CAP = Number(process.env.D_CAP ?? 15);
const N = Number(process.env.D_N ?? 6);
const GUARD = 0.3;

const parse = (spec) => {
  const [arm, times = 'x1'] = spec.trim().split(/\s+/u);
  const [tier, rest = ''] = arm.split('@');
  const [effort, compact] = rest.split('+');
  return { arm, tier, effort: effort || null, compact: compact === 'compact' ? 30 : 0, k: Number(times.slice(1)) };
};
const PICKS = { passport: parse(process.env.PICK_PASSPORT), ui: parse(process.env.PICK_UI), arch: parse(process.env.PICK_ARCH) };

const spent = () => {
  let total = 0;
  for (const axis of ['passport', 'ui', 'arch']) {
    const dir = path.join(D, 'runs', axis);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) total += Number(JSON.parse(readFileSync(path.join(dir, f), 'utf8')).costUsd ?? 0);
  }
  return total;
};
const sub = (script, args) =>
  new Promise((resolve) => {
    execFile(process.execPath, [`${S}/${script}`, ...args], { env: process.env, maxBuffer: 1 << 26, timeout: 40 * 60 * 1000 }, (err, stdout) => {
      resolve(err ? { error: String(err.message).slice(0, 160) } : JSON.parse(String(stdout).trim().split('\n').pop() || '{}'));
    });
  });

const fullOf = (repo) => readFileSync(`${D}/repos.txt`, 'utf8').split('\n').find((l) => l.split(' ')[0].endsWith(`/${repo}`))?.split(' ')[0] ?? repo;
const repos = readdirSync(`${D}/clones`, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort((a, b) => sha(fullOf(a), 'delamain-2026-12-18-D').localeCompare(sha(fullOf(b), 'delamain-2026-12-18-D')));

const jobs = [];
for (const repo of repos) {
  for (const axis of ['passport', 'ui']) {
    for (const tier of ['tier1', 'tier2']) jobs.push({ name: `${repo} ${axis} ${tier}`, run: () => modelArm({ repo, axis, tier }) });
    const p = PICKS[axis];
    if (p.effort) {
      for (let rep = 1; rep <= p.k; rep++) jobs.push({ name: `${repo} ${axis} ${p.arm}#${rep}`, run: () => sub('effort-arm.mjs', [axis, p.tier, p.effort, repo, String(rep)]) });
    }
  }
  for (const tier of ['tier1', 'tier2']) jobs.push({ name: `${repo} arch ${tier}`, run: () => mapArm({ repo, tier }) });
  const p = PICKS.arch;
  if (p.effort) {
    for (let rep = 1; rep <= p.k; rep++) jobs.push({ name: `${repo} arch ${p.arm}#${rep}`, run: () => sub('map-effort.mjs', [p.tier, p.effort, String(p.compact), repo, String(rep)]) });
  }
}
console.log(`start D $${spent().toFixed(2)}, ${jobs.length} jobs, picks ${JSON.stringify(PICKS)}, order ${repos.join(' ')}`);
let next = 0;
let inflight = 0;
const worker = async () => {
  while (next < jobs.length) {
    if (spent() + GUARD * (inflight + 1) > CAP) {
      console.log(`cut at job ${next} of ${jobs.length}, $${spent().toFixed(2)}`);
      next = jobs.length;
      return;
    }
    const job = jobs[next++];
    inflight++;
    try {
      const r = await job.run();
      console.log(`${job.name}: ${r.status ?? (r.error ? `error ${String(r.error).slice(0, 120)}` : 'pass')} ${r.seconds}s $${Number(r.costUsd ?? 0).toFixed(3)} (D $${spent().toFixed(2)})`);
    } catch (e) {
      console.log(`${job.name}: crash ${String(e?.message ?? e).slice(0, 200)}`);
    }
    inflight--;
  }
};
await Promise.all(Array.from({ length: N }, worker));
console.log(`D done, $${spent().toFixed(2)}`);
