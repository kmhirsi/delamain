import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cliVersion, dataDir, strippedOf, traceOf, workCopy } from 'file:///C:/Users/Khalil/Documents/repos/delamain/docs/discovery-study/harness/arms.mjs';
import { questionOf } from 'file:///C:/Users/Khalil/Documents/repos/delamain/docs/discovery-study/harness/codebook.mjs';
import { cheapRun } from 'file:///C:/Users/Khalil/Documents/repos/delamain/skills/ticket-swarm/health/context/probe.mjs';
import { withEffort } from './effort-arm.mjs';

const MODEL = /"model":"(claude-[^"]+)"/u;
const RUN_MS = 15 * 60 * 1000;
const MAP_CHARS = 16000;
const ARM = 'story@low';
const plain = ({ status, detail, findings, costUsd, at, ...answer }) => answer;
const read = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);

export const mapFor = (repo, rep) => read(path.join(dataDir(), 'runs', 'arch', `${repo}--tier1@high+compact--${((rep - 1) % 2) + 1}.json`));

export async function storyArm({ repo, axis, rep = 1 }) {
  const file = path.join(dataDir(), 'runs', axis, `${repo}--${ARM}--${rep}.json`);
  if (existsSync(file)) return read(file);
  const map = mapFor(repo, rep);
  if (!map?.map) return { arm: ARM, status: 'no-map', costUsd: 0, seconds: 0 };
  const passport = axis === 'passport' ? null : read(path.join(dataDir(), 'runs', 'passport', `${repo}--${ARM}--${rep}.json`));
  if (axis !== 'passport' && !passport) return { arm: ARM, status: 'no-passport', costUsd: 0, seconds: 0 };
  const text = map.map.length > MAP_CHARS ? `${map.map.slice(0, MAP_CHARS)}\n\n[map cut at ${MAP_CHARS} characters]` : map.map;
  const { prompt, schema } = questionOf(axis);
  const story = [
    'An earlier reader of this repository wrote the map below. Use it to know where to look. It may be wrong: check every answer against the files.',
    '<map>',
    text,
    '</map>',
    ...(passport?.answer ? ['The same reader described the repository like this:', '<passport>', JSON.stringify(passport.answer), '</passport>'] : []),
    '',
    prompt,
  ].join('\n');
  const root = workCopy(path.join(dataDir(), 'clones', repo), `${axis}-story-${rep}`);
  let out = '';
  const t0 = Date.now();
  const r = await cheapRun({ root, prompt: story, schema: JSON.stringify(schema), model: 'tier1', timeoutMs: RUN_MS, exec: withEffort('low'), onOut: (chunk) => { out += chunk; } });
  rmSync(root, { recursive: true, force: true });
  const result = {
    trace: traceOf(out, root),
    repo,
    axis,
    arm: ARM,
    effort: 'low',
    rep,
    mapRep: ((rep - 1) % 2) + 1,
    mapCostUsd: map.costUsd ?? 0,
    mapChars: map.map.length,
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

if (process.argv[1]?.endsWith('story-arm.mjs')) {
  const [axis, repo, rep = '1'] = process.argv.slice(2);
  const r = await storyArm({ repo, axis, rep: Number(rep) });
  console.log(JSON.stringify({ arm: r.arm, status: r.status, costUsd: r.costUsd, seconds: r.seconds, modelId: r.modelId, detail: r.detail }));
}
