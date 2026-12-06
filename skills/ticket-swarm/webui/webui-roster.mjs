// The agent roster of the Web UI view model: the roles and the models with their numbers of the last 30 days.
// The roles come from the `swarm-*.md` of `agents/` and `.claude/agents/`, and the orchestrator; "Plan it when" is the rubric of
// `update-gh-board`.
import path from 'node:path';
import { roundHistory } from './webui-history.mjs';
import { listFiles, readJson, readText } from '../runner/files.mjs';
import { DEFAULT_PROVIDER } from '../providers/overrides.mjs';

const DAY = 24 * 3600e3;
const WINDOW = 30 * DAY;
const ROLE_ORDER = ['coder', 'tester', 'reviewer', 'merger', 'optimizer', 'orchestrator'];
const MODEL_ORDER = ['Haiku', 'Sonnet', 'Opus'];
const ORCHESTRATOR = {
  file: '.claude/skills/orchestrate-parent/SKILL.md',
  fallback: 'skills/orchestrate-parent/SKILL.md',
  access: 'repo root, no worktree',
};
const RUBRIC = '.claude/skills/update-gh-board/SKILL.md';
const RUBRIC_FALLBACK = 'skills/update-gh-board/SKILL.md';

/**
 * The rounds of every ticket of the `runs` (the run summaries with their ticket states), oldest first. Each round
 * carries the `provider` of its run; a run with none is the default Provider.
 */
export const roundsOf = (runs) =>
  runs.flatMap((r) =>
    Object.values(r.tickets).flatMap((T) =>
      roundHistory(T).map((R) => Object.assign({}, R, { provider: r.providerId ?? null })),
    ),
  );

const mean = (xs) => (xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const num = (x) => Number(x) || 0;
const same = (a, b) => String(a ?? '').toLowerCase() === b.toLowerCase();
/** The Provider of a record or a round; one with none is the default Provider. */
const providerOf = (x) => x.provider || DEFAULT_PROVIDER;

/** The items whose time, `at(item)`, is in the 30 days up to `now`. */
const recent = (items, at, now) =>
  items.filter((x) => {
    const ms = Date.parse(at(x));
    return ms > now.getTime() - WINDOW && ms <= now.getTime();
  });

/** A value in double quotes, as the New agent form writes one with ": ", without them. */
function unquoted(value) {
  if (!value.startsWith('"')) {
    return value;
  }
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/** The `key: value` lines of the frontmatter of a markdown text. */
function frontmatter(text) {
  const block = /^---\r?\n(?<body>[\s\S]*?)\r?\n---/u.exec(text)?.groups.body ?? '';
  return Object.fromEntries(
    block
      .split(/\r?\n/u)
      .map((line) => /^(?<key>\w+):\s*(?<value>.*)$/u.exec(line)?.groups)
      .filter(Boolean)
      .map((g) => [g.key, unquoted(g.value.trim())]),
  );
}

/** The "Plan it when" text of each planned model, from the rubric table of `update-gh-board`. */
function planWhenOf(text) {
  const rows = text
    .split(/\r?\n/u)
    .map((line) => /^\|\s*(?<model>[A-Za-z]+)\s*\|(?<when>.*)\|\s*$/u.exec(line)?.groups)
    .filter(Boolean);
  return Object.fromEntries(rows.map((r) => [r.model, r.when.trim()]));
}

/** The access of a role: the orchestrator has no worktree; a read-only agent says so in its description. */
function accessOf(role, description = '') {
  if (role === 'orchestrator') {
    return ORCHESTRATOR.access;
  }
  return /read-only/iu.test(description) ? 'read-only' : 'own worktree';
}

/** The roles: each `swarm-*.md` agent definition, then the orchestrator, with its description and file. */
export function definitions(root) {
  // A definition in `.claude/agents` replaces the one of the same name in `agents`.
  const files = new Map(
    ['agents', '.claude/agents'].flatMap((dir) =>
      listFiles(path.join(root, dir)).map((name) => [name, `${dir}/${name}`]),
    ),
  );
  const agents = [...files]
    .map(([name, file]) => ({ role: /^swarm-(?<role>.+)\.md$/u.exec(name)?.groups.role, file }))
    .filter((d) => d.role);
  const orchText = readText(path.join(root, ORCHESTRATOR.file));
  const orchFile = orchText ? ORCHESTRATOR.file : ORCHESTRATOR.fallback;
  const all = [...agents, { role: 'orchestrator', file: orchFile }];
  return all.map(({ role, file }) => {
    const meta = frontmatter(readText(path.join(root, file)));
    return { role, file, description: meta.description ?? '', access: accessOf(role, meta.description) };
  });
}

const rank = (role) => {
  const i = ROLE_ORDER.indexOf(role);
  return i === -1 ? ROLE_ORDER.length : i;
};

/**
 * The roster of the agents as of `now`: `roles` from the agent definitions with the runs, mean time and mean cost
 * of each role over 30 days; `models` with the mean cost per agent run, the round pass rate (`passed` of
 * `rounds`, the rounds with a verdict) and the "Plan it when" rubric. A pinned role has its model in `pinned`.
 * Only the records and rounds of the active `provider` count; one with no provider is the default Provider.
 * Each model has its `tier` ('haiku' | 'sonnet' | 'opus').
 * @param {{ root: string, usage: object[], history: object[], now: Date, provider?: string }} opts `usage` are the
 *   records of `usage.jsonl`, `history` the rounds of every ticket (`roundsOf`)
 */
export function roster({ root, usage, history, now, provider }) {
  const active = provider || DEFAULT_PROVIDER;
  const pins = readJson(path.join(root, 'docs', 'agents', 'board.json'))?.swarm?.roleModels ?? {};
  const runs = recent(usage, (r) => r.t, now).filter((r) => providerOf(r) === active);
  const rounds = recent(history, (R) => R.startedAt, now).filter((R) => providerOf(R) === active);
  const rubric = planWhenOf(readText(path.join(root, RUBRIC)) || readText(path.join(root, RUBRIC_FALLBACK)));
  const roles = definitions(root)
    .toSorted((a, b) => rank(a.role) - rank(b.role) || a.role.localeCompare(b.role))
    .map(({ role, file, description, access }) => {
      const mine = runs.filter((r) => r.role === role);
      return {
        role,
        description,
        access,
        pinned: pins[role] ?? null,
        file,
        runs: mine.length,
        meanMs: mean(mine.map((r) => num(r.durationMs))),
        meanCost: mean(mine.map((r) => num(r.costUsd))),
      };
    });
  const models = MODEL_ORDER.map((model) => {
    const mine = runs.filter((r) => same(r.model, model));
    const closed = rounds.filter((R) => same(R.tier?.model, model) && R.verdict !== 'running');
    return {
      model,
      tier: model.toLowerCase(),
      meanCost: mean(mine.map((r) => num(r.costUsd))),
      passed: closed.filter((R) => R.verdict === 'pass').length,
      rounds: closed.length,
      planWhen: rubric[model] ?? '',
    };
  });
  return { roles, models };
}
