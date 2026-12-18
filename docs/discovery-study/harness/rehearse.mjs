import path from 'node:path';
import { AXES, TIERS, mapArm, modelArm, scriptArm } from './arms.mjs';

export const REHEARSAL = ['ignite', 'flameshot', 'next-commerce', 'fastapi-template', 'excalidraw', 'httpie'];

function jobsOf(stage, repos) {
  if (stage === 'models') {
    return TIERS.flatMap((tier) =>
      AXES.flatMap((axis) =>
        repos.map((repo) => ({ name: `${axis} ${tier} ${repo}`, run: () => modelArm({ repo, axis, tier }) })),
      ),
    );
  }
  if (stage === 'maps') {
    return TIERS.flatMap((tier) =>
      repos.map((repo) => ({ name: `arch ${tier} ${repo}`, run: () => mapArm({ repo, tier }) })),
    );
  }
  if (stage === 'scripts') {
    return ['passport', 'ui'].flatMap((axis) =>
      repos.map((repo) => ({ name: `${axis} script ${repo}`, run: () => scriptArm({ repo, axis }) })),
    );
  }
  if (stage === 'uxscript') {
    return repos.map((repo) => ({ name: `ux script ${repo}`, run: () => scriptArm({ repo, axis: 'ux' }) }));
  }
  throw new Error(`Unknown stage ${stage}`);
}

const line = (name, r) =>
  `${name}: ${r.status ?? (r.error ? 'fail' : 'pass')} ${r.seconds}s $${Number(r.costUsd ?? 0).toFixed(3)}${r.detail || r.error ? ` ${String(r.detail || r.error).slice(0, 160)}` : ''}`;

export async function runStage(stage, { repos = REHEARSAL, pool = 3 } = {}) {
  const jobs = jobsOf(stage, repos);
  let next = 0;
  let spent = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      try {
        const r = await job.run();
        spent += Number(r.costUsd ?? 0);
        console.log(`${line(job.name, r)} (total $${spent.toFixed(2)})`);
      } catch (e) {
        console.log(`${job.name}: crash ${String(e?.message ?? e).slice(0, 200)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: stage === 'uxscript' ? 1 : pool }, worker));
  console.log(`${stage} done, $${spent.toFixed(2)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const [stage, pool, ...repos] = process.argv.slice(2);
  await runStage(stage, { pool: Number(pool) || 3, repos: repos.length > 0 ? repos : REHEARSAL });
}
