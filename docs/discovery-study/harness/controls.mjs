import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { dataDir } from './arms.mjs';
import { codebookOf } from './codebook.mjs';
import { judgeClaim } from './judge.mjs';

const STUDY = path.resolve(import.meta.dirname, '..');
const read = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);

const failed = (result) => result.status === 'fail' || (result.orders ?? []).some((one) => one.status === 'fail');

async function cached(name, make) {
  const file = path.join(dataDir(), 'runs', 'controls', `${name}.json`);
  const hit = read(file);
  if (hit && !failed(hit)) {
    return hit;
  }
  const result = await make();
  if (failed(result)) {
    return result;
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(result, null, 1)}\n`);
  return result;
}

export async function claimControls({ book = codebookOf(), pool = 3 } = {}) {
  const { claims } = read(path.join(STUDY, 'controls', 'claims.json'));
  const rows = [];
  const queue = [...claims];
  const work = async () => {
    for (let claim = queue.shift(); claim; claim = queue.shift()) {
      const field = book[claim.axis].fields.find((one) => one.name === claim.field);
      const root = path.join(dataDir(), 'clones', claim.repo);
      const verdict = await cached(claim.id, () =>
        judgeClaim({ root, field, candidates: [claim.value], salt: claim.id }),
      );
      const said = verdict.status === 'pass' ? verdict.correct.length === 1 : null;
      rows.push({
        id: claim.id,
        repo: claim.repo,
        field: `${claim.axis}.${claim.field}`,
        value: claim.value,
        planted: claim.correct,
        said,
        right: said === claim.correct,
        cost: verdict.costUsd ?? 0,
        why: verdict.answer?.why,
      });
      console.log(
        `${claim.id} ${claim.repo} ${claim.axis}.${claim.field}=${claim.value}: planted ${claim.correct} judge ${said}`,
      );
    }
  };
  await Promise.all(Array.from({ length: pool }, work));
  rows.sort((a, b) => a.id.localeCompare(b.id));
  return {
    rows,
    right: rows.filter((one) => one.right).length,
    of: rows.length,
    cost: rows.reduce((sum, one) => sum + one.cost, 0),
  };
}

if (process.argv[1] === import.meta.filename) {
  const result = await claimControls({ pool: Number(process.argv[2] ?? 3) });
  console.log(`right ${result.right}/${result.of}, cost $${result.cost.toFixed(3)}`);
  for (const one of result.rows.filter((row) => !row.right)) {
    console.log(`WRONG ${one.id} ${one.field}=${one.value}: ${one.why}`);
  }
}
