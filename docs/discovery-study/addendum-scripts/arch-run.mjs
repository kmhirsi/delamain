import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { heldRepos, S, spent } from './heldset.mjs';

const CAP = Number(process.env.ARCH_CAP ?? 12);
const GUARD = 0.3;
const N = Number(process.env.ARCH_N ?? 4);
const isNew = (f) => f.includes('@');

const one = (r, compact, rep) =>
  new Promise((resolve) => {
    const arm = `tier1@high${compact ? '+compact' : ''}`;
    if (existsSync(path.join(r.data, 'runs', 'arch', `${r.repo}--${arm}--${rep}.json`))) return resolve();
    execFile(process.execPath, [`${S}/map-effort.mjs`, 'tier1', 'high', String(compact), r.repo, String(rep)], { env: { ...process.env, DISCOVERY_DATA: r.data }, maxBuffer: 1 << 26, timeout: 40 * 60 * 1000 }, (err, stdout) => {
      const last = String(stdout).trim().split('\n').pop() ?? '';
      console.log(`${r.set} ${r.repo} ${arm}#${rep}: ${err ? `error ${String(err.message).slice(0, 160)}` : last} (new arch $${spent(['arch'], isNew).toFixed(2)})`);
      resolve();
    });
  });

const repos = heldRepos();
const jobs = repos.flatMap((r) => [() => one(r, 0, 1), () => one(r, 30, 1), () => one(r, 0, 2), () => one(r, 30, 2)]);
console.log(`start new arch $${spent(['arch'], isNew).toFixed(2)}, ${jobs.length} jobs`);
let next = 0;
let inflight = 0;
const worker = async () => {
  while (next < jobs.length) {
    if (spent(['arch'], isNew) + GUARD * (inflight + 1) > CAP) {
      console.log(`cut at job ${next} of ${jobs.length} (repo ${repos[Math.floor(next / 4)].repo}), $${spent(['arch'], isNew).toFixed(2)}`);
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
console.log(`arch done, new arch $${spent(['arch'], isNew).toFixed(2)}`);
