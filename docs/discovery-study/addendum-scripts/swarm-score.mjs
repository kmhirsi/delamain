import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { heldRepos, S } from './heldset.mjs';

const H = 'file:///C:/Users/Khalil/Documents/repos/delamain/docs/discovery-study/harness';
const { codebookOf } = await import(`${H}/codebook.mjs`);
const { armScore, jaccard, mapScore, repoScore, trackedOf } = await import(`${H}/score.mjs`);
const { truthOf } = await import(`${H}/tally.mjs`);

const book = codebookOf();
const KEY = { passport: 'kind', ui: 'stack' };
const FIRST = { passport: 'kind', ui: 'ui' };
const OLD = ['script', 'tier1', 'tier2', 'tier3'];
const KS = [3, 5, 10];
const PICKABLE_K = [3, 5];
const read = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
const listOf = (v) => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]);
const norm = (v) => {
  const k = String(v ?? '').trim().toLowerCase();
  return k.startsWith('other:') ? 'other' : k;
};
const one = (v) => norm(listOf(v)[0] ?? '');
const half = (n) => Math.ceil(n / 2);
const runOf = (r, axis, arm, rep = 1) => read(path.join(r.data, 'runs', axis, `${r.repo}--${arm}--${rep}.json`));

function plurality(values) {
  const count = new Map();
  values.forEach((v, at) => {
    const c = count.get(v) ?? { n: 0, at };
    c.n += 1;
    count.set(v, c);
  });
  return [...count.entries()].sort((a, b) => b[1].n - a[1].n || a[1].at - b[1].at)[0]?.[0];
}

export function combine(axis, answers) {
  const fields = book[axis].fields;
  const winner = plurality(answers.map((a) => one(a[FIRST[axis]])));
  const sub = answers.filter((a) => one(a[FIRST[axis]]) === winner);
  const m = sub.length;
  const out = {};
  for (const f of fields) {
    if (f.type === 'text') {
      out[f.name] = sub.find((a) => a[f.name])?.[f.name] ?? '';
      continue;
    }
    if (f.type === 'one') {
      const v = plurality(sub.map((a) => one(a[f.name])));
      out[f.name] = sub.map((a) => listOf(a[f.name])[0]).find((x) => one(x) === v) ?? '';
      continue;
    }
    const count = new Map();
    for (const a of sub) {
      for (const e of new Set(listOf(a[f.name]).map(norm))) {
        count.set(e, (count.get(e) ?? 0) + 1);
      }
    }
    const keep = [...count.entries()].filter(([, n]) => n >= half(m)).map(([e]) => e);
    out[f.name] = keep.map((e) => sub.flatMap((a) => listOf(a[f.name])).find((x) => norm(x) === e));
  }
  return out;
}

const sim = (axis, a, b) => {
  const fs = book[axis].fields.filter((f) => f.type !== 'text');
  const s = fs.map((f) => (f.type === 'one' ? Number(one(a[f.name]) === one(b[f.name])) : jaccard(listOf(a[f.name]).map(norm), listOf(b[f.name]).map(norm))));
  return s.reduce((x, y) => x + y, 0) / s.length;
};

function medoid(axis, answers) {
  let best = 0;
  let bestScore = -1;
  answers.forEach((a, i) => {
    const others = answers.filter((_, j) => j !== i);
    const s = others.length ? others.reduce((t, b) => t + sim(axis, a, b), 0) / others.length : 1;
    if (s > bestScore) {
      bestScore = s;
      best = i;
    }
  });
  return answers[best];
}

const passes = (s, keyField) => s && s.mean >= 0.9 && s.under <= 0.1 && (s.fields[keyField] ?? 0) >= 0.9;

const repos = heldRepos();
const rows = [];
const diag = [];
for (const r of repos) {
  const truth = truthOf(r.repo);
  const root = path.join(r.data, 'clones', r.repo);
  for (const axis of ['passport', 'ui']) {
    const whole = truth[axis];
    const score = (answer) => repoScore(axis, answer ?? undefined, whole, { root, judged: {} });
    const add = (arm, answer, costUsd, seconds, extra = {}) => rows.push({ set: r.set, repo: r.repo, axis, arm, costUsd, seconds, raw: score(answer), ...extra });
    for (const arm of [...OLD, 'tier2@low', 'tier2@medium']) {
      const run = runOf(r, axis, arm);
      if (run) add(arm, run.answer, run.costUsd ?? 0, run.seconds ?? 0);
    }
    const reps = Array.from({ length: 10 }, (_, i) => runOf(r, axis, 'tier1@low', i + 1));
    if (reps[0]) add('tier1@low', reps[0].answer, reps[0].costUsd ?? 0, reps[0].seconds ?? 0);
    for (const k of KS) {
      const runs = reps.slice(0, k);
      if (runs.some((x) => !x)) continue;
      const answered = runs.filter((x) => x.status === 'pass' && x.answer).map((x) => x.answer);
      const costUsd = runs.reduce((t, x) => t + (x.costUsd ?? 0), 0);
      const seconds = Math.max(...runs.map((x) => x.seconds ?? 0));
      const ok = answered.length >= half(k);
      add(`tier1@low×${k}`, ok ? combine(axis, answered) : null, costUsd, seconds, { failedSwarm: !ok });
      add(`tier1@low×${k} medoid`, ok ? medoid(axis, answered) : null, costUsd, seconds);
      if (k === 5) {
        const agreeOn = (name) => (ok ? answered.filter((a) => one(a[name]) === plurality(answered.map((b) => one(b[name])))).length / answered.length : 0);
        const sure = ok && agreeOn(FIRST[axis]) >= 0.8 && agreeOn(KEY[axis]) >= 0.8;
        const up = runOf(r, axis, 'tier2');
        add('cascade×5→tier2 (exploratory)', sure || !up ? (ok ? combine(axis, answered) : null) : up.answer, costUsd + (sure || !up ? 0 : up.costUsd ?? 0), seconds + (sure || !up ? 0 : up.seconds ?? 0), { escalated: !sure && Boolean(up) });
      }
      if (k === 10 && ok && score(answered[0])) {
        for (const name of Object.keys(score(answered[0]).fields).filter((n) => book[axis].fields.find((f) => f.name === n).type !== 'text')) {
          const each = answered.map((a) => score(a).fields[name].score);
          const vals = answered.map((a) => (book[axis].fields.find((f) => f.name === name).type === 'one' ? one(a[name]) : JSON.stringify(listOf(a[name]).map(norm).sort())));
          const modal = plurality(vals);
          const agree = vals.filter((v) => v === modal).length / vals.length;
          const modalScore = each[vals.indexOf(modal)];
          diag.push({ set: r.set, repo: r.repo, axis, field: name, agree, oracle: Math.max(...each), modalScore, systematic: agree >= 0.8 && modalScore === 0 });
        }
      }
    }
  }
}

const complete = (axis, arms) => {
  const ok = new Set(repos.map((r) => r.repo));
  for (const arm of arms) {
    const have = new Set(rows.filter((x) => x.axis === axis && x.arm === arm).map((x) => x.repo));
    for (const repo of [...ok]) if (!have.has(repo)) ok.delete(repo);
  }
  return ok;
};

const report = { claims: {}, arch: {}, diag: {} };
const lines = [];
for (const axis of ['passport', 'ui']) {
  const arms = [...new Set(rows.filter((x) => x.axis === axis).map((x) => x.arm))];
  const core = arms.filter((a) => !a.includes('medoid') && !a.endsWith('×10') && a !== 'tier3' && a !== 'script');
  const common = complete(axis, core);
  const table = {};
  for (const arm of arms) {
    const mine = rows.filter((x) => x.axis === axis && x.arm === arm && common.has(x.repo));
    const s = armScore(mine.map((x) => x.raw));
    if (!s) continue;
    table[arm] = { ...s, repos: mine.length, costPerRepo: mine.reduce((t, x) => t + x.costUsd, 0) / mine.length, secondsPerRepo: mine.reduce((t, x) => t + x.seconds, 0) / mine.length, failedSwarms: mine.filter((x) => x.failedSwarm).length, whole: mine.length === common.size, pass: mine.length === common.size && passes(s, KEY[axis]) };
  }
  const pickable = Object.keys(table).filter((a) => !a.includes('medoid') && !a.includes('exploratory') && !(a.includes('×') && !PICKABLE_K.some((k) => a.endsWith(`×${k}`))));
  const byCost = pickable.sort((a, b) => table[a].costPerRepo - table[b].costPerRepo || table[a].secondsPerRepo - table[b].secondsPerRepo);
  const passing = byCost.filter((a) => table[a].pass);
  const near = byCost.filter((a) => table[a].whole && table[a].mean >= (table.tier2?.mean ?? 1) - 0.02);
  const pick = passing[0] ?? near[0];
  report.claims[axis] = { common: [...common], table, pick, rule: passing.length ? 'cheapest passing' : 'none passes: cheapest within 0.02 of tier2 mean' };
  lines.push(`\n## ${axis} (n=${common.size} repos common to every pickable arm)\n`);
  lines.push('| Arm | Mean | Under 0.70 | Key field | $/repo | s/repo | Pass |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const [arm, s] of Object.entries(table).sort((a, b) => a[1].costPerRepo - b[1].costPerRepo)) {
    lines.push(`| ${arm} | ${s.mean.toFixed(3)} | ${Math.round(s.under * s.n)}/${s.n} | ${(s.fields[KEY[axis]] ?? 0).toFixed(2)} | ${s.costPerRepo.toFixed(4)} | ${Math.round(s.secondsPerRepo)} | ${s.pass ? 'yes' : s.whole ? 'no' : 'partial'} |`);
  }
  const viewed = (arm) => rows.filter((x) => x.axis === axis && x.arm === arm && common.has(x.repo) && x.raw && x.raw.mean >= 0.9).length;
  const scoredRepos = [...common].filter((repo) => rows.some((x) => x.axis === axis && x.repo === repo && x.raw));
  const anyArm = scoredRepos.filter((repo) => rows.some((x) => x.axis === axis && x.repo === repo && x.costUsd <= 15 && !x.arm.includes('medoid') && x.raw && x.raw.mean >= 0.9)).length;
  const esc = rows.filter((x) => x.axis === axis && x.arm.startsWith('cascade') && common.has(x.repo) && x.escalated).length;
  report.claims[axis].viewed = { pick: viewed(pick), anyArmUnder15: anyArm, of: scoredRepos.length, cascadeEscalated: esc };
  lines.push(`\nRepos at 0.9 or better: pick ${viewed(pick)}/${scoredRepos.length}; some arm at $15 or less (oracle, not deployable) ${anyArm}/${scoredRepos.length}. Cascade escalated ${esc}/${common.size} repos to tier2.`);
  lines.push(`\nPick: **${pick}** (${report.claims[axis].rule}). Field means: ${Object.entries(table[pick]?.fields ?? {}).map(([f, v]) => `${f} ${v.toFixed(2)}`).join(', ')}`);
  const d = diag.filter((x) => x.axis === axis);
  const fields = [...new Set(d.map((x) => x.field))];
  lines.push(`\nDiagnostics, tier1@low ×10 (${new Set(d.map((x) => x.repo)).size} repos):\n`);
  lines.push('| Field | Mean agreement | Oracle (any run right) | Modal right | Systematic errors |');
  lines.push('| --- | ---: | ---: | ---: | ---: |');
  for (const f of fields) {
    const x = d.filter((y) => y.field === f);
    const avg = (g) => x.reduce((t, y) => t + g(y), 0) / x.length;
    lines.push(`| ${f} | ${avg((y) => y.agree).toFixed(2)} | ${avg((y) => y.oracle).toFixed(2)} | ${avg((y) => y.modalScore).toFixed(2)} | ${x.filter((y) => y.systematic).length} |`);
  }
  report.diag[axis] = d;
}

const mapRows = [];
for (const r of repos) {
  const truth = truthOf(r.repo);
  const tracked = trackedOf(path.join(r.data, 'clones', r.repo));
  for (const [arm, reps] of [['tier1', [1]], ['tier2', [1]], ['tier3', [1]], ['tier1@high', [1, 2]], ['tier1@high+compact', [1, 2]]]) {
    for (const rep of reps) {
      const run = runOf(r, 'arch', arm, rep);
      if (!run) continue;
      mapRows.push({ set: r.set, repo: r.repo, arm, rep, costUsd: run.costUsd ?? 0, seconds: run.seconds ?? 0, compactions: run.compactions ?? null, reads: run.trace?.reads ?? null, scored: run.map ? mapScore(run.map, tracked, truth.arch) : null });
    }
  }
}
const archArms = ['tier1', 'tier2', 'tier3', 'tier1@high', 'tier1@high+compact'];
const archCommon = new Set(repos.map((r) => r.repo).filter((repo) => ['tier1', 'tier2', 'tier1@high', 'tier1@high+compact'].every((a) => mapRows.some((x) => x.repo === repo && x.arm === a))));
const mean = (l) => (l.length ? l.reduce((t, x) => t + x, 0) / l.length : null);
const archTable = {};
for (const arm of archArms) {
  const mine = mapRows.filter((x) => x.arm === arm && archCommon.has(x.repo));
  if (!mine.length) continue;
  const sc = mine.map((x) => x.scored).filter(Boolean);
  const gate = mine.filter((x) => x.scored?.gate).length / mine.length;
  const entry = mean(sc.map((x) => x.entry).filter((x) => x !== null));
  const outside = mean(sc.map((x) => x.outside).filter((x) => x !== null));
  archTable[arm] = { maps: mine.length, repos: new Set(mine.map((x) => x.repo)).size, gate, gateTwo: mine.filter((x) => x.scored?.gateTwoPercent).length / mine.length, coverage: mean(sc.map((x) => x.coverage)), entry, outside, costPerMap: mean(mine.map((x) => x.costUsd)), secondsPerMap: mean(mine.map((x) => x.seconds)), compacted: mine.filter((x) => x.compactions > 0).length, pass: gate >= 0.9 && (entry ?? 0) >= 0.9 && (outside ?? 0) >= 0.8 };
}
const archPassing = Object.keys(archTable).filter((a) => archTable[a].pass).sort((a, b) => archTable[a].costPerMap - archTable[b].costPerMap);
const archPick = archPassing[0] ?? Object.keys(archTable).filter((a) => archTable[a].gate >= (archTable.tier2?.gate ?? 1) - 0.02).sort((a, b) => archTable[a].costPerMap - archTable[b].costPerMap)[0];
report.arch = { common: [...archCommon], table: archTable, pick: archPick, rule: archPassing.length ? 'cheapest passing' : 'none passes: cheapest within 0.02 of tier2 gate rate', rows: mapRows.map(({ scored, ...x }) => ({ ...x, gate: scored?.gate ?? false, coverage: scored?.coverage, gone: scored?.gone?.length, entry: scored?.entry, outside: scored?.outside })) };
lines.push(`\n## arch (n=${archCommon.size} repos with every tier1/tier2 arm; tier3 where it ran)\n`);
lines.push('| Arm | Maps | Gate | Gate 2% | Coverage | Entry | Outside | $/map | s/map | Compacted | Pass |');
lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
for (const [arm, s] of Object.entries(archTable)) {
  const f = (v) => (v === null || v === undefined ? '-' : v.toFixed(2));
  lines.push(`| ${arm} | ${s.maps} | ${f(s.gate)} | ${f(s.gateTwo)} | ${f(s.coverage)} | ${f(s.entry)} | ${f(s.outside)} | ${s.costPerMap.toFixed(3)} | ${Math.round(s.secondsPerMap)} | ${s.compacted} | ${s.pass ? 'yes' : 'no'} |`);
}
lines.push(`\nPick: **${archPick}** (${report.arch.rule}).`);
const storyRows = [];
for (const r of repos) {
  const truth = truthOf(r.repo);
  const root = path.join(r.data, 'clones', r.repo);
  for (const axis of ['passport', 'ui', 'ux']) {
    const whole = axis === 'ux' ? { class: truth.ux.class } : truth[axis];
    for (const rep of [1, 2, 3]) {
      const story = runOf(r, axis, 'story@low', rep);
      const solo = runOf(r, axis, 'tier1@low', rep);
      if (!story || !solo || story.status === 'no-map' || story.status === 'no-passport') continue;
      const sc = (run) => repoScore(axis, run.answer ?? undefined, whole, { root, judged: {} });
      storyRows.push({ set: r.set, repo: r.repo, axis, rep, story: sc(story), solo: sc(solo), storyCost: story.costUsd ?? 0, soloCost: solo.costUsd ?? 0, mapCost: story.mapCostUsd ?? 0 });
    }
  }
}
lines.push('\n## story variant (exploratory, not pickable): map → passport → UI and UX, each tier1@low, against independent tier1@low on the same rep\n');
lines.push('| Axis | Runs | Repos | Story mean | Solo mean | Story − solo | Story better / worse / same | Story $/run | Solo $/run |');
lines.push('| --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: |');
report.story = {};
for (const axis of ['passport', 'ui', 'ux']) {
  const x = storyRows.filter((y) => y.axis === axis && y.story && y.solo);
  if (!x.length) continue;
  const m = (g) => x.reduce((t, y) => t + g(y), 0) / x.length;
  const better = x.filter((y) => y.story.mean > y.solo.mean + 1e-9).length;
  const worse = x.filter((y) => y.story.mean < y.solo.mean - 1e-9).length;
  const s = { runs: x.length, repos: new Set(x.map((y) => y.repo)).size, story: m((y) => y.story.mean), solo: m((y) => y.solo.mean), better, worse, storyCost: m((y) => y.storyCost), soloCost: m((y) => y.soloCost) };
  report.story[axis] = s;
  lines.push(`| ${axis} | ${s.runs} | ${s.repos} | ${s.story.toFixed(3)} | ${s.solo.toFixed(3)} | ${(s.story - s.solo).toFixed(3)} | ${better} / ${worse} / ${x.length - better - worse} | ${s.storyCost.toFixed(4)} | ${s.soloCost.toFixed(4)} |`);
}
lines.push(`\nThe story runs read the tier1@high+compact map (mean $${mean(storyRows.map((y) => y.mapCost))?.toFixed(3) ?? '-'} per map, paid once per repo and rep and shared by the three views).`);
writeFileSync(`${S}/swarm-score.json`, JSON.stringify({ report, rows, storyRows }, null, 1));
writeFileSync(`${S}/swarm-score.md`, lines.join('\n') + '\n');
console.log(lines.join('\n'));
