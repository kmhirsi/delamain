import { failedTestFiles } from '../merge/failed-files.mjs';
import { runRemote } from './remote-run.mjs';
import { setupOf, swarmAt } from './request.mjs';
import { gitAt } from './snapshot.mjs';
import { patchMachine, readRunLog, writeTrial } from './store.mjs';

const FRESH_MS = 60 * 60e3;
const TESTS_STEP = 3;
const UNKNOWN = { by: 'unknown' };
const SETTINGS = [
  ['install', 'the install command'],
  ['env', 'the variables'],
];

function lastGood({ machine, repo, home }) {
  const passed = readRunLog(home).findLast(
    (r) => r.machine === machine.id && r.repo === repo && r.kind === 'gate' && r.result === 'ok' && r.sha,
  );
  const own = machine.repos?.[repo];
  return passed ?? (own?.sha ? { sha: own.sha, cmd: own.cmd, at: own.at } : null);
}

const listDiff = (name, before = [], after = []) => {
  const [gone, come] = [before.filter((x) => !after.includes(x)), after.filter((x) => !before.includes(x))];
  return gone.length + come.length > 0 ? [`${name} ${gone.join(', ') || 'none'} → ${come.join(', ') || 'none'}`] : [];
};

export function setupDiff(before, after) {
  return [
    ...listDiff('tools', before.tools, after.tools),
    ...listDiff('packages', before.packages, after.packages),
    ...SETTINGS.filter(([key]) => JSON.stringify(before[key]) !== JSON.stringify(after[key])).map(([, name]) => name),
  ];
}

async function keysChanged(cwd, [from, to], keys = []) {
  if (keys.length === 0) {
    return [];
  }
  const names = await gitAt(cwd, ['diff', '--name-only', from, to, '--', ...keys.map((key) => `:/${key}`)]);
  return names.split('\n').filter(Boolean);
}

const only = (retest, files) => `${retest} ${files.map((f) => `"${f}"`).join(' ')}`;

async function probeOf({ job, good, failed, retest, now }) {
  const { cwd, cmd } = job;
  if (failed.length === 0) {
    const known = good.cmd !== cmd || now - good.at < FRESH_MS;
    return known ? null : { cmd, files: [] };
  }
  const there = (await gitAt(cwd, ['ls-tree', '--name-only', good.sha, '--', ...failed])).split('\n').filter(Boolean);
  return { cmd: only(retest, there), files: there, isNew: there.length === 0 };
}

export async function judge({ machine, job, order, out, home, dial, now = Date.now() }) {
  const { cwd, repo } = job;
  try {
    const { retest } = await swarmAt(cwd, order.sha);
    const failed = retest ? failedTestFiles(out, cwd) : [];
    if (failed.length > 0) {
      const alone = await runRemote(dial, { ...order, cwd, repo, cmd: only(retest, failed) });
      if (alone.kind === 'test' && alone.code === 0) {
        return { by: 'luck', files: failed };
      }
    }
    const good = lastGood({ machine, repo, home });
    if (!good) {
      return UNKNOWN;
    }
    const probe = await probeOf({ job, good, failed, retest, now });
    if (!probe) {
      return UNKNOWN;
    }
    const before = await setupOf(cwd, good.sha, await swarmAt(cwd, good.sha));
    const again = { ...order, ...before, cwd, repo, sha: good.sha, cmd: probe.cmd };
    const run = async () => await runRemote(dial, again);
    const first = probe.isNew ? { kind: 'test', code: 0 } : await run();
    const last = first.kind === 'test' && first.code === 0 ? first : await run();
    if (last.kind === 'timeout' || last.kind === 'left') {
      return UNKNOWN;
    }
    if (last.code !== 0) {
      const what = probe.files.length > 0 ? 'The tests that failed' : 'The tests';
      const why = `This machine changed. ${what} also fail there on ${good.sha.slice(0, 8)}, which passed there before.`;
      return { by: 'machine', why, files: probe.files, detail: last.why ?? '' };
    }
    const changed = [
      ...setupDiff(before, order),
      ...(await keysChanged(cwd, [good.sha, order.sha], order.share?.keys)),
    ];
    return { by: 'change', changed, isNew: probe.isNew === true, sha: good.sha };
  } catch {
    return UNKNOWN;
  }
}

export function verdictText({ by, changed, isNew, sha, files }, name) {
  if (by === 'luck') {
    return `Neither: the tests that failed passed when they ran again alone on the same code. They are flaky: ${files.join(' ')}`;
  }
  if (by === 'unknown') {
    return `It is not known which one: there was nothing to compare with on ${name}.`;
  }
  const start = isNew
    ? `The tests that failed are new since ${sha.slice(0, 8)}, the last commit that passed on ${name}`
    : `The machine is fine: these tests pass on ${name} on ${sha.slice(0, 8)}, so this change broke them`;
  const setup = changed.length > 0 ? ` It also changes what the tests run with: ${changed.join('; ')}.` : '';
  return `${start}.${setup}`;
}

export function setAside(machine, { repo, home }, { why, files, detail }) {
  patchMachine(machine.id, (m) => ({ repos: { ...m.repos, [repo]: { ...m.repos?.[repo], ok: false } } }), home);
  const at = Date.now();
  const trial = {
    aside: true,
    repo,
    pid: process.pid,
    state: 'fail',
    step: TESTS_STEP,
    startedAt: at,
    at,
    gates: [],
    files,
    why,
    detail,
  };
  writeTrial(machine.id, trial, home);
}
