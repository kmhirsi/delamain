import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cliVersion, dataDir, strippedOf, traceOf, workCopy } from 'file:///C:/Users/Khalil/Documents/repos/delamain/docs/discovery-study/harness/arms.mjs';
import { cheapRun } from 'file:///C:/Users/Khalil/Documents/repos/delamain/skills/ticket-swarm/health/index.mjs';
import { mapRun } from 'file:///C:/Users/Khalil/Documents/repos/delamain/skills/ticket-swarm/webui/codebase/webui-codebase-map.mjs';
import { sh } from 'file:///C:/Users/Khalil/Documents/repos/delamain/skills/ticket-swarm/runner/interface-processes.mjs';

const MODEL = /"model":"(claude-[^"]+)"/u;

export async function mapEffort({ repo, tier, effort, compact, rep }) {
  const arm = `${tier}@${effort}${compact ? '+compact' : ''}`;
  const file = path.join(dataDir(), 'runs', 'arch', `${repo}--${arm}--${rep}.json`);
  if (existsSync(file)) {
    return JSON.parse(readFileSync(file, 'utf8'));
  }
  if (compact) {
    process.env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE = String(compact);
  }
  const root = workCopy(path.join(dataDir(), 'clones', repo), `arch-${arm.replace(/[@+]/gu, '-')}-${rep}`);
  const t0 = Date.now();
  let map = null;
  let error = null;
  let cost = 0;
  let out = '';
  try {
    const exec = (bin, args, options) => sh(bin, [...args, '--effort', effort], options);
    const run = (options) =>
      cheapRun({
        ...options,
        model: tier,
        exec,
        onOut: (chunk) => {
          out += chunk;
        },
      });
    const draw = async ({ after }) => {
      map = after;
      return null;
    };
    const r = await mapRun({ root, mode: 'first', dryRun: true, run, draw });
    cost = r?.cost ?? 0;
  } catch (e) {
    error = String(e?.message ?? e).slice(0, 400);
  }
  const trace = traceOf(out, root);
  rmSync(root, { recursive: true, force: true });
  const result = {
    repo,
    axis: 'arch',
    arm,
    effort,
    compact: compact ?? null,
    rep,
    seconds: Math.round((Date.now() - t0) / 1000),
    costUsd: cost,
    error,
    compactions: (out.match(/compact_boundary/gu) ?? []).length,
    trace,
    modelId: MODEL.exec(out)?.[1] ?? null,
    cli: cliVersion(),
    stripped: strippedOf(path.join(dataDir(), 'clones', repo)),
    map,
  };
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

if (process.argv[1]?.endsWith('map-effort.mjs')) {
  const [tier, effort, compact, repo, rep = '1'] = process.argv.slice(2);
  const r = await mapEffort({ repo, tier, effort, compact: compact === '0' ? undefined : Number(compact), rep: Number(rep) });
  console.log(JSON.stringify({ arm: r.arm, costUsd: r.costUsd, seconds: r.seconds, error: r.error, compactions: r.compactions, reads: r.trace?.reads, outside: r.trace?.outside?.length, modelId: r.modelId }));
}
