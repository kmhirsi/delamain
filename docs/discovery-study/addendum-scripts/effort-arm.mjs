import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cliVersion, dataDir, strippedOf, traceOf, workCopy } from 'file:///C:/Users/Khalil/Documents/repos/delamain/docs/discovery-study/harness/arms.mjs';
import { questionOf } from 'file:///C:/Users/Khalil/Documents/repos/delamain/docs/discovery-study/harness/codebook.mjs';
import { cheapRun } from 'file:///C:/Users/Khalil/Documents/repos/delamain/skills/ticket-swarm/health/context/probe.mjs';
import { sh } from 'file:///C:/Users/Khalil/Documents/repos/delamain/skills/ticket-swarm/runner/interface-processes.mjs';

const MODEL = /"model":"(claude-[^"]+)"/u;
const RUN_MS = 15 * 60 * 1000;
const plain = ({ status, detail, findings, costUsd, at, ...answer }) => answer;

export const armName = (tier, effort) => (effort ? `${tier}@${effort}` : tier);

export function withEffort(effort) {
  return effort ? (bin, args, options) => sh(bin, [...args, '--effort', effort], options) : undefined;
}

export async function effortArm({ repo, axis, tier, effort, rep = 1 }) {
  const arm = armName(tier, effort);
  const file = path.join(dataDir(), 'runs', axis, `${repo}--${arm}--${rep}.json`);
  if (existsSync(file)) {
    return JSON.parse(readFileSync(file, 'utf8'));
  }
  const root = workCopy(path.join(dataDir(), 'clones', repo), `${axis}-${arm.replace('@', '-')}-${rep}`);
  const { prompt, schema } = questionOf(axis);
  let out = '';
  const t0 = Date.now();
  const r = await cheapRun({
    root,
    prompt,
    schema: JSON.stringify(schema),
    model: tier,
    timeoutMs: RUN_MS,
    exec: withEffort(effort),
    onOut: (chunk) => {
      out += chunk;
    },
  });
  rmSync(root, { recursive: true, force: true });
  const result = {
    trace: traceOf(out, root),
    repo,
    axis,
    arm,
    effort: effort ?? null,
    rep,
    seconds: Math.round((Date.now() - t0) / 1000),
    costUsd: r.costUsd ?? 0,
    status: r.status,
    detail: r.status === 'pass' ? '' : r.detail,
    modelId: MODEL.exec(out)?.[1] ?? null,
    cli: cliVersion(),
    stripped: strippedOf(path.join(dataDir(), 'clones', repo)),
    answer: r.status === 'pass' ? plain(r) : null,
  };
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

if (process.argv[1]?.endsWith('effort-arm.mjs')) {
  const [axis, tier, effort, repo, rep = '1'] = process.argv.slice(2);
  const r = await effortArm({ repo, axis, tier, effort: effort === 'default' ? undefined : effort, rep: Number(rep) });
  console.log(JSON.stringify({ arm: r.arm, status: r.status, costUsd: r.costUsd, seconds: r.seconds, modelId: r.modelId, detail: r.detail }));
}
