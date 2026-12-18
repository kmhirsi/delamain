import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { heldRepos, S, spent } from './heldset.mjs';

const CAP = Number(process.env.CLAIMS_CAP ?? 15);
const GUARD = 0.12;
const N = Number(process.env.CLAIMS_N ?? 6);
const AXES = ['passport', 'ui'];
const isNew = (f) => f.includes('@');

const one = (r, axis, tier, effort, rep) =>
  new Promise((resolve) => {
    const file = path.join(r.data, 'runs', axis, `${r.repo}--${tier}@${effort}--${rep}.json`);
    if (existsSync(file)) return resolve();
    execFile(process.execPath, [`${S}/effort-arm.mjs`, axis, tier, effort, r.repo, String(rep)], { env: { ...process.env, DISCOVERY_DATA: r.data }, maxBuffer: 1 << 26, timeout: 20 * 60 * 1000 }, (err, stdout) => {
      const last = String(stdout).trim().split('\n').pop() ?? '';
      console.log(`${r.set} ${r.repo} ${axis} ${tier}@${effort}#${rep}: ${err ? `error ${String(err.message).slice(0, 160)}` : last} (new claims $${spent(AXES, isNew).toFixed(2)})`);
      resolve();
    });
  });

const repos = heldRepos().filter((r) => !process.argv[2] || r.repo === process.argv[2]);
const jobs = repos.flatMap((r) =>
  AXES.flatMap((axis) => [
    ...Array.from({ length: 10 }, (_, i) => () => one(r, axis, 'tier1', 'low', i + 1)),
    () => one(r, axis, 'tier2', 'low', 1),
    () => one(r, axis, 'tier2', 'medium', 1),
  ]),
);
console.log(`start new claims $${spent(AXES, isNew).toFixed(2)}, ${jobs.length} jobs, order ${repos.map((r) => r.repo).join(' ')}`);
let next = 0;
let inflight = 0;
const worker = async () => {
  while (next < jobs.length) {
    if (spent(AXES, isNew) + GUARD * (inflight + 1) > CAP) {
      console.log(`cut at job ${next} of ${jobs.length}, $${spent(AXES, isNew).toFixed(2)}`);
      next = jobs.length;
      return;
    }
    const job = jobs[next++];
    inflight++;
    await job();
    inflight--;
  }
};
await Promise.all(Array.from({ length: N }, worker));
console.log(`claims done, new claims $${spent(AXES, isNew).toFixed(2)}`);
