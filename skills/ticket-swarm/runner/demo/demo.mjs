import { spawnSync } from 'node:child_process';
import { codeRepo, readMark } from '../../../update-gh-board/board.mjs';
import { appendFileSync, lstatSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { listFiles, processAlive, readJson } from '../files.mjs';
import { opt } from '../commands/options.mjs';
import { loadPipeline } from '../pipeline/pipeline.mjs';
import { git as gitSync } from '../run-files/proc.mjs';
import { contractLines, readContract } from './demo-contract.mjs';
import { nextAttempt, proofDir, proofPrText, validateProof, writeProof } from './proof.mjs';

export const DEMO_ROLE = 'swarm-demonstrator';
const PINNED = { model: 'tier3', effort: 'high' };
export const MARKER = 'demo.json';

export const DEMO_SCHEMA = {
  type: 'object',
  properties: {
    version: { type: 'number' },
    parent: { type: 'number' },
    milestone: { type: 'string' },
    attempt: { type: 'number' },
    head: { type: 'string' },
    base: { type: 'string' },
    startedAt: { type: 'string' },
    endedAt: { type: 'string' },
    verdict: { type: 'string', enum: ['PASS', 'GAPS', 'BLOCKED'] },
    reason: { type: 'string' },
    scenarios: { type: 'array', items: { type: 'object' } },
    gaps: { type: 'array', items: { type: 'object' } },
    script: { type: ['string', 'null'] },
    cost: { type: ['number', 'null'] },
  },
  required: ['version', 'parent', 'milestone', 'attempt', 'head', 'base', 'verdict', 'scenarios', 'gaps'],
};

export function milestoneName(at) {
  const value = String(at ?? '').trim();
  if (value === 'pr') {
    return 'pr';
  }
  const n = /^human[:-](?<n>\d+)$/u.exec(value)?.groups.n;
  if (!n) {
    throw new Error(`demo: --at must be pr or human:<n>, not "${value}"`);
  }
  return `human-${n}`;
}

export const demoDir = (root, parent, milestone) => path.join(root, '.tmp-demo', `p${parent}-${milestone}`);

function acceptanceOf(body) {
  const lines = String(body ?? '').split(/\r?\n/u);
  const start = lines.findIndex((l) => /^#+\s*Acceptance\b/iu.test(l));
  if (start === -1) {
    return [];
  }
  const end = lines.findIndex((l, i) => i > start && /^#+\s/u.test(l));
  return lines
    .slice(start + 1, end === -1 ? undefined : end)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.replace(/^[-*]\s+(?:\[[ xX]\]\s+)?/u, ''));
}

function childLines(child) {
  if (typeof child === 'string') {
    return [`- ${child}`];
  }
  const n = child?.n ?? child?.number;
  const head = `### #${n ?? '?'}${child?.title ? ` ${child.title}` : ''}`;
  const items = Array.isArray(child?.acceptance)
    ? child.acceptance
    : typeof child?.acceptance === 'string'
      ? [child.acceptance]
      : acceptanceOf(child?.body);
  return [head, ...(items.length > 0 ? items.map((i) => `- ${i}`) : ['- (no acceptance items)'])];
}

export function demoPrompt({
  parent,
  milestone,
  spec,
  children,
  base,
  head,
  dir,
  proof,
  attempt,
  unread = {},
  contract = null,
}) {
  const lines = [
    `Demo of parent #${parent}, milestone ${milestone}${attempt ? `, attempt ${attempt}` : ''}.`,
    '',
    `- base commit: ${base} (before the feature), cloned at ${path.join(dir, 'base')}`,
    `- head commit: ${head} (the milestone), cloned at ${path.join(dir, 'head')}`,
    `- demo folder: ${dir}`,
  ];
  if (proof) {
    lines.push(`- proof folder: ${proof}`);
  }
  lines.push(
    '',
    'Both clones have their dependencies installed. Prove each story on both sides, write proof.json into the',
    'proof folder and return the same JSON object as your result.',
    '',
    `## Parent #${parent} spec`,
    '',
    unread.spec ? `(the spec could not be read: ${unread.spec})` : String(spec ?? '').trim() || '(no spec)',
    '',
    '## Children and their acceptance items',
    '',
  );
  const list = Array.isArray(children) ? children : [];
  if (unread.children) {
    lines.push(`(the children could not be read: ${unread.children})`);
  } else if (list.length === 0) {
    lines.push('(no children)');
  }
  for (const c of list) {
    lines.push(...childLines(c), '');
  }
  lines.push(...contractLines(contract));
  return `${lines.join('\n').trimEnd()}\n`;
}

async function ghOut(deps, args) {
  const r = await deps.gh(args);
  if (r === null || r === undefined || typeof r === 'string') {
    return r ?? '';
  }
  if (r.code !== undefined && r.code !== 0) {
    throw new Error(`gh ${args.slice(0, 2).join(' ')} failed: ${String(r.err || r.out || '').slice(0, 300)}`);
  }
  return String(r.out ?? '');
}

const parseJson = (text, fallback) => {
  try {
    return JSON.parse(text) ?? fallback;
  } catch {
    return fallback;
  }
};

async function readIssues(cfg, parent, deps) {
  const repo = ['--repo', cfg.repo];
  let spec = '';
  let children = [];
  const unread = {};
  try {
    const issue = parseJson(await ghOut(deps, ['issue', 'view', String(parent), ...repo, '--json', 'title,body']), {});
    spec = [issue.title, issue.body].filter(Boolean).join('\n\n');
  } catch (error) {
    unread.spec = error.message;
  }
  try {
    const list = parseJson(await ghOut(deps, ['api', `repos/${cfg.repo}/issues/${parent}/sub_issues`]), []);
    children = Array.isArray(list) ? list.map((c) => ({ n: c.number, title: c.title, body: c.body })) : [];
  } catch (error) {
    unread.children = error.message;
  }
  return { spec, children, unread };
}

const gitText = async (deps, cwd, ...args) => String((await deps.git(cwd, ...args)) ?? '').trim();

async function defaultRef(deps, root) {
  try {
    const remote = await gitText(deps, root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD');
    if (remote) {
      return remote;
    }
  } catch {}
  return 'main';
}

export async function commits(deps, root, parent) {
  const branch = `parent/${parent}`;
  const head = await gitText(deps, root, 'rev-parse', `${branch}^{commit}`);
  const base = await gitText(deps, root, 'merge-base', branch, await defaultRef(deps, root));
  if (!head || !base) {
    throw new Error(`demo: no base or head for ${branch}`);
  }
  return { base, head };
}

const iso = (deps) => {
  const t = deps.now ? deps.now() : new Date();
  return new Date(t).toISOString();
};

export const demoRunning = (m, pidAlive = processAlive) => Boolean(m && !m.endedAt && m.pid && pidAlive(m.pid));

const running = new Map();

function blockedProof(fields, reason) {
  return { ...fields, verdict: 'BLOCKED', reason, scenarios: [], gaps: [], script: null, cost: null };
}

const IDENTITY = ['parent', 'milestone', 'attempt', 'head', 'base'];

function takeResult(result, fields, endedAt) {
  const proof = typeof result === 'string' ? parseJson(result, result) : result;
  const errors = validateProof(proof);
  if (errors.length === 0) {
    errors.push(...IDENTITY.filter((k) => proof[k] !== fields[k]).map((k) => `${k}: must be ${fields[k]}`));
  }
  if (errors.length > 0) {
    return blockedProof(
      { ...fields, endedAt },
      `The demonstrator result is not a valid proof: ${errors.slice(0, 5).join('; ')}`,
    );
  }
  return proof;
}

async function prepareClone(cfg, into, ref, deps) {
  rmSync(into, { recursive: true, force: true });
  await deps.clone(cfg.root, into, ref);
  const command = cfg.swarm?.install;
  if (command) {
    await deps.install(into, command);
  }
}

async function prepareClones({ cfg, dir, base, head }, deps) {
  await Promise.all([
    prepareClone(cfg, path.join(dir, 'base'), base, deps),
    prepareClone(cfg, path.join(dir, 'head'), head, deps),
  ]);
}

function runSettings(cfg) {
  try {
    return loadPipeline(cfg.root, cfg.swarm ?? {})?.agents?.[DEMO_ROLE] ?? {};
  } catch {
    return {};
  }
}

async function demoBody({ cfg, parent, milestone, base, head, dir }, deps) {
  const { root } = cfg;
  const attempt = nextAttempt(root, parent, milestone);
  const proofFolder = proofDir(root, parent, milestone, attempt);
  mkdirSync(proofFolder, { recursive: true });
  const startedAt = iso(deps);
  const fields = { version: 1, parent, milestone, attempt, head, base, startedAt };
  const marker = path.join(dir, MARKER);
  writeFileSync(marker, JSON.stringify({ pid: process.pid, parent, milestone, attempt, head, base, startedAt }));
  const short = head.slice(0, 7);
  await deps.log(`DEMO start p${parent} ${milestone} attempt ${attempt} head ${short}`);
  await deps.emit({ event: 'start', t: startedAt, parent, milestone, attempt, head, base, dir: proofFolder });
  let proof;
  try {
    await prepareClones({ cfg, dir, base, head }, deps);
    const { spec, children, unread } = await readIssues(cfg, parent, deps);
    const contract = readContract(path.join(dir, 'head'), parent);
    const prompt = demoPrompt({
      contract,
      parent,
      milestone,
      spec,
      children,
      base,
      head,
      dir,
      proof: proofFolder,
      attempt,
      unread,
    });
    const result = await deps.runAgent({
      role: DEMO_ROLE,
      ...PINNED,
      settings: runSettings(cfg),
      cwd: path.join(dir, 'head'),
      prompt,
      schema: DEMO_SCHEMA,
      parent,
      milestone,
    });
    proof = takeResult(result, fields, iso(deps));
  } catch (error) {
    const why = String(error?.message ?? error)
      .split('\n')[0]
      .slice(0, 300);
    proof = blockedProof({ ...fields, endedAt: iso(deps) }, `The demo did not run: ${why}`);
  }
  writeProof(proofFolder, proof);
  const endedAt = iso(deps);
  writeFileSync(marker, JSON.stringify({ ...readJson(marker), endedAt, verdict: proof.verdict }));
  const reason = proof.reason ? `: ${String(proof.reason).replaceAll(/\r?\n/gu, ' ').slice(0, 300)}` : '';
  await deps.log(`DEMO ${proof.verdict} p${parent} ${milestone} attempt ${attempt} head ${short}${reason}`);
  await deps.emit({
    event: 'end',
    t: endedAt,
    parent,
    milestone,
    attempt,
    head,
    verdict: proof.verdict,
    reason: proof.reason ?? '',
  });
  if (milestone === 'pr' && !readMark(cfg.root)) {
    const repo = ['--repo', codeRepo(cfg)];
    await ghOut(deps, ['pr', 'comment', `parent/${parent}`, ...repo, '--body', proofPrText(proof)]);
  }
  return proof;
}

export async function runDemo({ cfg, parent, milestone }, deps) {
  const n = Number(parent);
  const name = milestoneName(milestone);
  const dir = demoDir(cfg.root, n, name);
  const before = running.get(dir);
  const job = (async () => {
    const own = await commits(deps, cfg.root, n);
    const other = await before;
    const marker = other ? null : readJson(path.join(dir, MARKER));
    const busy = other ?? (demoRunning(marker) ? marker : null);
    if (busy && busy.head === own.head) {
      return null;
    }
    if (busy) {
      throw new Error(`demo: p${n} ${name} runs for ${String(busy.head).slice(0, 7)}`);
    }
    return own;
  })();
  if (before) {
    const found = await job;
    return found && runDemo({ cfg, parent: n, milestone: name }, deps);
  }
  running.set(
    dir,
    job.catch(() => null),
  );
  try {
    const found = await job;
    if (!found) {
      return null;
    }
    mkdirSync(dir, { recursive: true });
    return await demoBody({ cfg, parent: n, milestone: name, ...found, dir }, deps);
  } finally {
    running.delete(dir);
  }
}

function holdsWorktree(p) {
  return ['', 'base', 'head'].some((sub) => {
    try {
      return lstatSync(path.join(p, sub, '.git')).isFile();
    } catch {
      return false;
    }
  });
}

export function gcDemos(root, { dry = false, pidAlive = processAlive } = {}) {
  const home = path.join(root, '.tmp-demo');
  const out = [];
  for (const name of listFiles(home)) {
    const p = path.join(home, name);
    if (!/^p\d+-(?:pr|design|human-\d+)$/u.test(name) || !lstatSync(p).isDirectory() || holdsWorktree(p)) {
      continue;
    }
    if (demoRunning(readJson(path.join(p, MARKER)), pidAlive)) {
      out.push(`keep .tmp-demo/${name}: its demo runs`);
      continue;
    }
    if (dry) {
      out.push(`would remove .tmp-demo/${name}`);
      continue;
    }
    try {
      rmSync(p, { recursive: true, force: true, maxRetries: 3 });
      out.push(`removed .tmp-demo/${name}`);
    } catch (error) {
      out.push(`could not remove .tmp-demo/${name} (${error.code ?? 'in use'})`);
    }
  }
  return out;
}

function mustRun(command, args, { cwd, shell = false } = {}) {
  const r = spawnSync(command, args, { cwd, shell, encoding: 'utf8', windowsHide: true, maxBuffer: 64 << 20 });
  if (r.status !== 0) {
    throw new Error(
      `${[command, ...args].join(' ')} failed: ${`${r.stderr ?? ''}${r.error ?? ''}`.trim().slice(0, 300)}`,
    );
  }
  return r.stdout ?? '';
}

export async function realDeps(cfg, parent, { tier = PINNED, name = 'demo' } = {}) {
  const { SwarmTicket } = await import('../loop/ticket.mjs');
  const key = `p${parent}`;
  class SwarmDemo extends SwarmTicket {
    readOnly = true;
    agentTier() {
      return { ...tier };
    }
  }
  const swarm = new SwarmDemo(cfg, key);
  const events = path.join(swarm.dir, `${key}.demo.jsonl`);
  return {
    git: gitSync,
    gh: (args) => {
      const r = spawnSync('gh', args, { encoding: 'utf8', windowsHide: true, maxBuffer: 64 << 20 });
      return { code: r.status ?? 1, out: (r.stdout ?? '').trim(), err: `${r.stderr ?? ''}${r.error ?? ''}`.trim() };
    },
    clone: (root, into, ref) => {
      mustRun('git', ['clone', '--quiet', '--no-checkout', root, into]);
      mustRun('git', ['-C', into, 'checkout', '--quiet', '--detach', ref]);
    },
    install: (cwd, command) => mustRun(command, [], { cwd, shell: true }),
    runAgent: async ({ role, cwd, prompt, schema, settings, milestone }) => {
      if (settings?.timeoutMin) {
        swarm.sw.agentTimeoutMin = settings.timeoutMin;
      }
      return swarm.agent({ role, n: parent, cwd, tier: { ...tier }, prompt, schema, part: `${name}-${milestone}` });
    },
    now: () => new Date(),
    log: (line) => swarm.emit(line),
    emit: (event) => appendFileSync(events, `${JSON.stringify(event)}\n`),
  };
}

export async function demoCommand(cfg, [count, ...a]) {
  const parent = Number(count);
  const at = opt(a, '--at');
  if (!parent || !at) {
    throw new Error('demo needs a parent and a milestone, like: demo 267 --at pr');
  }
  const milestone = milestoneName(at);
  const proof = await runDemo({ cfg, parent, milestone }, await realDeps(cfg, parent));
  if (!proof) {
    console.log(`A demo of p${parent} ${milestone} for this head runs already.`);
    return;
  }
  console.log(`${proof.verdict}${proof.reason ? `: ${proof.reason}` : ''}`);
}
