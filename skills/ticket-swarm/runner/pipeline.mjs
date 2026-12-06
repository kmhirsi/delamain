// The pipeline of a repo: `docs/agents/pipeline.json`, or the default that describes the loop of today.
// Design: `docs/PIPELINE.md`.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readJson } from './files.mjs';
import { DEFAULT_LADDER } from './ladder.mjs';
import { BUILTIN_PROFILES, profileErrors } from './pipeline-profiles.mjs';
import { isObject, schemaErrors } from './pipeline-schema.mjs';

export { resolvePipeline, unitOf } from './pipeline-profiles.mjs';

export const PIPELINE_FILE = 'docs/agents/pipeline.json';

export const DEFAULT_PIPELINE = {
  version: 1,
  stages: [
    {
      id: 'build',
      kind: 'work',
      agents: [
        { role: 'coder', agent: 'swarm-coder', owns: 'source' },
        { role: 'tester', agent: 'swarm-tester', owns: 'tests', skipWhen: 'Tests: none' },
      ],
    },
    { id: 'merge', kind: 'merge', order: ['base', 'coder', 'tester'], conflict: 'owner', resolver: 'swarm-merger' },
    { id: 'gates', kind: 'gates', commands: [], rerun: [], fail: 'soft' },
    {
      id: 'review',
      kind: 'review',
      agents: [{ role: 'reviewer', agent: 'swarm-reviewer' }],
      splitAbove: 4000,
      fail: 'hard',
    },
    { id: 'land', kind: 'land' },
  ],
  back: { to: 'build', who: 'roles-in-findings' },
  ladder: structuredClone(DEFAULT_LADDER),
  profiles: BUILTIN_PROFILES,
};

const defined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** The stage keys that a file can omit, by stage kind. */
const OMITTABLE = new Map([
  ['gates', ['commands', 'rerun']],
  ['review', ['splitAbove']],
]);

/** `stage`, with the value of `defaults` for each key that it omits. */
function withDefaults(stage, defaults) {
  const missing = OMITTABLE.get(stage?.kind)?.filter((key) => stage[key] === undefined) ?? [];
  const from = defaults.stages.find((s) => s.kind === stage?.kind);
  return missing.length > 0
    ? { ...stage, ...structuredClone(Object.fromEntries(missing.map((k) => [k, from[k]]))) }
    : stage;
}

const boardLadder = (sw) => ({
  ...DEFAULT_PIPELINE.ladder,
  ...defined({ softFailsPerTier: sw.gateFailsPerTier, pin: sw.roleModels }),
});

/** The default, with what `board.json` says. */
export function defaultPipeline(sw = {}) {
  const p = structuredClone(DEFAULT_PIPELINE);
  // The default holds no value for these: the board keys replace them.
  const board = {
    gates: defined({ commands: sw.ticketChecks ?? sw.checks, rerun: sw.rerun }),
    review: defined({ splitAbove: sw.reviewMaxLines }),
  };
  for (const s of p.stages) {
    Object.assign(s, board[s.kind]);
  }
  p.ladder = structuredClone(boardLadder(sw));
  return p;
}

/** A file, completed from `board.json`, else the default. A part with a wrong type stays, for the check to name it. */
export function completed(file, sw) {
  if (!isObject(file) || !Array.isArray(file.stages)) {
    return file;
  }
  const defaults = defaultPipeline(sw);
  const stages = file.stages.map((s) => withDefaults(s, defaults));
  const work = stages.find((s) => s?.kind === 'work');
  const ladder = file.ladder ?? {};
  return {
    ...file,
    stages,
    back: file.back ?? { to: work?.id ?? DEFAULT_PIPELINE.back.to, who: DEFAULT_PIPELINE.back.who },
    ladder: isObject(ladder) ? structuredClone({ ...boardLadder(sw), ...ladder }) : ladder,
  };
}

const pipelinePath = (root) => path.join(root, ...PIPELINE_FILE.split('/'));

/** The pipeline in use at `root`, unchecked (see `validatePipeline`). `sw`: the `swarm` block of `board.json`. */
export function loadPipeline(root, sw = readJson(path.join(root, 'docs', 'agents', 'board.json'))?.swarm ?? {}) {
  const file = pipelinePath(root);
  if (!existsSync(file)) {
    return defaultPipeline(sw);
  }
  let value;
  try {
    value = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`${PIPELINE_FILE}: not valid JSON: ${error.message}`, { cause: error });
  }
  return completed(value, sw);
}

/** The units (profiles) of the pipeline in use at `root`, in the order of the file. */
export function listUnits(root) {
  const { profiles } = loadPipeline(root) ?? {};
  return Object.entries(isObject(profiles) ? profiles : {}).map(([name, p]) => ({
    name,
    about: p?.about,
    when: p?.when,
  }));
}

/** `listUnits`, or undefined when the pipeline file cannot be read: then no unit is checked. */
export function knownUnits(root) {
  try {
    return listUnits(root);
  } catch {
    return undefined;
  }
}

const list = (v) => (Array.isArray(v) ? v : []);

/** `work` first, `merge` second, `land` last, one of each, and at least one `review`. */
function orderErrors(stages) {
  const out = [];
  const places = new Map([
    [0, 'work'],
    [1, 'merge'],
    [stages.length - 1, 'land'],
  ]);
  for (const [i, kind] of places) {
    if (stages[i]?.kind !== kind) {
      const place = { work: 'first', merge: 'second', land: 'last' }[kind];
      const field = stages[i] ? `stages[${i}].kind` : 'stages';
      out.push({ field, message: `the ${place} stage must be "${kind}"` });
    }
  }
  for (const [i, s] of stages.entries()) {
    if (['work', 'merge', 'land'].includes(s?.kind) && places.get(i) !== s.kind) {
      out.push({ field: `stages[${i}].kind`, message: `only one "${s.kind}" stage, in its place` });
    }
  }
  if (!stages.some((s) => s?.kind === 'review')) {
    out.push({ field: 'stages', message: 'needs at least one "review" stage' });
  }
  return out;
}

/** The names that must be unique: stage ids, and roles over all stages. */
function nameErrors(stages) {
  const out = [];
  const ids = new Set();
  const roles = new Set();
  const unique = (seen, name, field) => {
    if (seen.has(name)) {
      out.push({ field, message: `"${name}" is used twice` });
    }
    seen.add(name);
  };
  for (const [i, s] of stages.entries()) {
    unique(ids, s?.id, `stages[${i}].id`);
    for (const [k, a] of list(s?.agents).entries()) {
      const field = `stages[${i}].agents[${k}].role`;
      unique(roles, a?.role, field);
      // These two name branches of the ticket.
      if (a?.role === 'base' || a?.role === 'merge') {
        out.push({ field, message: `"${a.role}" is a reserved name` });
      }
    }
  }
  return out;
}

const agentFile = (root, name) => path.join(root, '.claude', 'agents', `${name}.md`);

function agentErrors(stages, root) {
  const named = stages.flatMap((s, i) => [
    ...list(s?.agents).map((a, k) => [a?.agent, `stages[${i}].agents[${k}].agent`]),
    ...(s?.kind === 'merge' ? [[s.resolver, `stages[${i}].resolver`]] : []),
  ]);
  return named
    .filter(([name]) => typeof name === 'string' && !existsSync(agentFile(root, name)))
    .map(([name, field]) => ({ field, message: `no agent definition .claude/agents/${name}.md` }));
}

/** The merge order names `base` and each worker once. */
function mergeErrors(stages, workers) {
  const i = stages.findIndex((s) => s?.kind === 'merge');
  const order = stages[i]?.order;
  if (!Array.isArray(order)) {
    return [];
  }
  const names = ['base', ...workers];
  const field = `stages[${i}].order`;
  const unknown = order.flatMap((name, k) =>
    names.includes(name) && order.indexOf(name) === k
      ? []
      : [{ field: `${field}[${k}]`, message: `"${name}" is not "base" or a worker, or is there twice` }],
  );
  const missing = names.filter((name) => !order.includes(name));
  return [...unknown, ...missing.map((name) => ({ field, message: `lacks "${name}"` }))];
}

export const WHO = ['roles-in-findings', 'all-workers'];

/** The `who` of the `back` of a check stage: a `WHO` value, or a list of worker roles. */
function stageBackErrors(stages, workers) {
  return stages.flatMap((s, i) => {
    const who = s?.back?.who;
    const field = `stages[${i}].back.who`;
    if (who === undefined || WHO.includes(who)) {
      return [];
    }
    if (!Array.isArray(who) || who.length === 0) {
      return [{ field, message: `must be one of: ${WHO.join(', ')}, or a list of worker roles` }];
    }
    return who.flatMap((role, k) =>
      workers.includes(role) ? [] : [{ field: `${field}[${k}]`, message: `"${role}" is not a worker` }],
    );
  });
}

/** The errors of the names, the agent definitions, the merge order and the stage `back` of `stages`. */
function staffErrors(stages, root) {
  const workers = list(stages.find((s) => s?.kind === 'work')?.agents).map((a) => a?.role);
  return [
    ...nameErrors(stages),
    ...agentErrors(stages, root),
    ...mergeErrors(stages, workers),
    ...stageBackErrors(stages, workers),
  ];
}

/**
 * The check stages (`gates`, `review`) of `stages` that run in a round. With `recheck: 'from-failed'` and the
 * id of the stage that failed last round, those from that stage on; else all of them.
 */
export function checksFrom(stages, failedId, recheck) {
  const checks = stages.filter((s) => s?.kind === 'gates' || s?.kind === 'review');
  const at = recheck === 'from-failed' && failedId ? checks.findIndex((s) => s.id === failedId) : -1;
  return at > 0 ? checks.slice(at) : checks;
}

function backErrors(back, stages) {
  const work = stages.find((s) => s?.kind === 'work');
  return typeof back?.to === 'string' && work && back.to !== work.id
    ? [{ field: 'back.to', message: `must be the id of the "work" stage: "${work.id}"` }]
    : [];
}

/** The name of the orchestrator in the run settings. It is a skill: it has no file in `.claude/agents/`. */
export const ORCHESTRATOR_AGENT = 'orchestrator';

/** The definitions whose capped run cannot go to the optimizer: the optimizer, the merger and the orchestrator. */
const SELF_CAPPED = ['swarm-optimizer', 'swarm-merger', ORCHESTRATOR_AGENT];

const entries = (v) => Object.entries(isObject(v) ? v : {});

/** The stages, whole or in part, that a unit writes: those it adds, the settings it replaces, the agents it appends. */
const unitStages = (profile) => [
  ...list(profile?.add).map((entry) => entry?.stage),
  ...entries(profile?.stages).map(([, set]) => set),
  ...entries(profile?.agents).map(([, agents]) => ({ agents })),
];

/** The definition names that the stages and the units of `pipeline` use, and the resolvers among them. */
function usedAgents(pipeline) {
  const stages = [...pipeline.stages, ...entries(pipeline.profiles).flatMap(([, profile]) => unitStages(profile))];
  const resolvers = stages.map((s) => s?.resolver).filter((name) => typeof name === 'string');
  const agents = stages.flatMap((s) => list(s?.agents).map((a) => a?.agent));
  return { used: new Set([ORCHESTRATOR_AGENT, ...resolvers, ...agents]), resolvers };
}

/** The values of the run settings `set` that the schema checker does not read. */
function capValueErrors(set, at) {
  const out = [];
  const { autocompact, budgetUsd } = set;
  if (
    autocompact !== undefined &&
    autocompact !== 'auto' &&
    !(Number.isInteger(autocompact) && autocompact >= 100_000)
  ) {
    out.push({ field: `${at}.autocompact`, message: 'must be "auto" or an integer of 100000 or more' });
  }
  if (budgetUsd !== undefined && !(Number.isFinite(budgetUsd) && budgetUsd > 0)) {
    out.push({ field: `${at}.budgetUsd`, message: 'must be a number above 0' });
  }
  return out;
}

/** The errors of the run settings `set` of the agent `name`, at the field `at`. */
function oneRunSettingErrors([name, set], at, { used, selfCapped, root }) {
  const out = [];
  // A name of another form is no file name: it is not looked up.
  const known = used.has(name) || (/^[A-Za-z][\w-]*$/u.test(name) && existsSync(agentFile(root, name)));
  if (!known) {
    out.push({ field: at, message: `no agent of the pipeline is "${name}", and no file .claude/agents/${name}.md` });
  }
  if (!isObject(set)) {
    return out;
  }
  if (set.atCap === 'optimizer' && selfCapped.has(name)) {
    out.push({ field: `${at}.atCap`, message: `"${name}" cannot go to the optimizer: use "climb", "stop" or "ask"` });
  }
  out.push(...capValueErrors(set, at));
  return out;
}

/**
 * The errors of the run settings (`agents`, and `settings` of each unit): each key names an agent that the pipeline
 * uses or that has a file in `.claude/agents/`, and an agent that cannot go to the optimizer does not ask for it.
 */
function runSettingErrors(pipeline, root) {
  const { used, resolvers } = usedAgents(pipeline);
  const known = { used, selfCapped: new Set([...SELF_CAPPED, ...resolvers]), root };
  const maps = [
    ['agents', pipeline.agents],
    ...entries(pipeline.profiles).map(([unit, profile]) => [`profiles.${unit}.settings`, profile?.settings]),
  ];
  return maps.flatMap(([field, map]) =>
    entries(map).flatMap((entry) => oneRunSettingErrors(entry, `${field}.${entry[0]}`, known)),
  );
}

/** All that is wrong with `pipeline` in the repo at `root`. An empty list: it is valid. */
export function validatePipeline(pipeline, root) {
  const shape = schemaErrors(pipeline);
  if (!Array.isArray(pipeline?.stages)) {
    return shape;
  }
  const { stages } = pipeline;
  return [
    ...shape,
    ...orderErrors(stages),
    ...staffErrors(stages, root),
    ...backErrors(pipeline.back, stages),
    ...profileErrors(pipeline.profiles, stages, (changed) => staffErrors(changed, root)),
    ...runSettingErrors(pipeline, root),
  ];
}

const errorLines = (errors) => errors.map((e) => `  ${e.field}: ${e.message}`).join('\n');

/** Throw, with each wrong field, when the pipeline in use at `root` is not valid. */
function assertValid(root) {
  const errors = validatePipeline(loadPipeline(root), root);
  if (errors.length > 0) {
    const source = existsSync(pipelinePath(root)) ? PIPELINE_FILE : 'the default pipeline';
    throw new Error(`Invalid pipeline (${source}):\n${errorLines(errors)}`);
  }
}

/** Before a run starts: refuse an invalid file. With no file, the swarm runs as it does today. */
export function checkPipelineFile(root) {
  if (existsSync(pipelinePath(root))) {
    assertValid(root);
  }
}

/** `swarm.mjs pipeline show|check`. */
export function pipelineCommand({ root }, [action]) {
  if (action === 'show') {
    console.log(JSON.stringify(loadPipeline(root), null, 2));
  } else if (action === 'check') {
    assertValid(root);
    console.log(`pipeline OK${existsSync(pipelinePath(root)) ? `: ${PIPELINE_FILE}` : ': no file, the default'}`);
  } else {
    throw new Error('pipeline needs show or check');
  }
}
