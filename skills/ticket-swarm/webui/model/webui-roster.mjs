// The agent roster of the Web UI view model: the roles and the models with their numbers of the last 30 days.
// The roles come from the `swarm-*.md` of `agents/` and `.claude/agents/`, and the orchestrator; "Plan it when" is the rubric of
// `update-gh-board`.
import path from 'node:path';
import { roundHistory } from './webui-history.mjs';
import { listFiles, readJson, readText } from '../../runner/interface-files.mjs';
import { EFFORTS, TIERS, tierKey, tierTitle } from '../../runner/interface-ladder.mjs';
import { AGENT_DENY, AGENT_TOOLS, DEFAULT_PROVIDER } from '../../providers/index.mjs';

const DAY = 24 * 3600e3;
const WINDOW = 30 * DAY;
const ROLE_ORDER = ['coder', 'tester', 'reviewer', 'merger', 'optimizer', 'orchestrator'];
const MODEL_ORDER = TIERS;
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

/** The log line that names the unit of a ticket (`profileEvents` of the runner writes it). */
const UNIT_LINE = /^(?:profile (?<unit>[^\s,]+)|Tests: none, no tester(?: \(profile (?<builtin>[^)]+)\))?)/u;
/** The name of the pipeline as written: a ticket with no unit ran with it. */
const DEFAULT_UNIT = 'default';

/** The unit of each ticket that the log `lines` of a run name, by ticket number: the last one the log says. */
function unitsOf(lines) {
  const units = new Map();
  for (const { ticket, text } of lines) {
    if (ticket !== null && !units.has(ticket)) {
      units.set(ticket, DEFAULT_UNIT);
    }
    const named = UNIT_LINE.exec(text)?.groups;
    if (ticket !== null && named) {
      units.set(ticket, named.unit ?? named.builtin ?? DEFAULT_UNIT);
    }
  }
  return units;
}

/**
 * The tickets of the `runs` (the run summaries with their ticket states and log lines): each with its `phase`,
 * its `rounds` (oldest first), its `cost`, its `provider` (its own, else that of its run) and its `unit`. The
 * unit is the one the log of the run names, `default` when the log has lines of the ticket and names none, and
 * null when the log has no line of the ticket.
 */
export const ticketsOf = (runs) =>
  runs.flatMap((r) => {
    const units = unitsOf(r.lines ?? []);
    return Object.entries(r.tickets).map(([n, T]) => ({
      phase: T.phase ?? null,
      rounds: roundHistory(T),
      cost: T.cost,
      provider: T.provider || r.providerId || null,
      unit: units.get(Number(n)) ?? null,
    }));
  });

const mean = (xs) => (xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const num = (x) => Number(x) || 0;
const same = (a, b) => String(a ?? '').toLowerCase() === b.toLowerCase();
/** Whether `a` names the tier `tier`: a tier key, or an old model name of a record made before tiers. */
const sameTier = (a, tier) => tierKey(a) === tier;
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
export function frontmatter(text) {
  const block = /^---\r?\n(?<body>[\s\S]*?)\r?\n---/u.exec(text)?.groups.body ?? '';
  return Object.fromEntries(
    block
      .split(/\r?\n/u)
      .map((line) => /^(?<key>\w+):\s*(?<value>.*)$/u.exec(line)?.groups)
      .filter(Boolean)
      .map((g) => [g.key, unquoted(g.value.trim())]),
  );
}

/** The "Plan it when" text of each planned model by tier key, from the rubric table of `update-gh-board`. */
function planWhenOf(text) {
  const rows = text
    .split(/\r?\n/u)
    .map((line) => /^\|\s*(?<model>[A-Za-z][\w ]*?)\s*\|(?<when>.*)\|\s*$/u.exec(line)?.groups)
    .filter(Boolean);
  return Object.fromEntries(rows.map((r) => [tierKey(r.model) ?? r.model, r.when.trim()]));
}

/** The access of a role: the orchestrator has no worktree; a read-only agent says so in its description. */
function accessOf(role, description = '') {
  if (role === 'orchestrator') {
    return ORCHESTRATOR.access;
  }
  return /read-only/iu.test(description) ? 'read-only' : 'own worktree';
}

/**
 * The roles: each `swarm-*.md` agent definition, then the orchestrator, with its description and file.
 * `definition` is the name of the agent definition, the key of its run settings in the pipeline file; the
 * orchestrator, a skill with no definition file, has `orchestrator`.
 */
export function definitions(root) {
  // A definition in `.claude/agents` replaces the one of the same name in `agents`.
  const files = new Map(
    ['agents', '.claude/agents'].flatMap((dir) =>
      listFiles(path.join(root, dir)).map((name) => [name, `${dir}/${name}`]),
    ),
  );
  const agents = [...files]
    .map(([name, file]) => ({ definition: /^(?<name>swarm-.+)\.md$/u.exec(name)?.groups.name, file }))
    .filter((d) => d.definition)
    .map(({ definition, file }) => ({ role: definition.slice('swarm-'.length), file, definition }));
  const orchText = readText(path.join(root, ORCHESTRATOR.file));
  const orchFile = orchText ? ORCHESTRATOR.file : ORCHESTRATOR.fallback;
  const all = [...agents, { role: 'orchestrator', file: orchFile, definition: 'orchestrator' }];
  return all.map(({ role, file, definition }) => {
    const meta = frontmatter(readText(path.join(root, file)));
    return { role, definition, file, description: meta.description ?? '', access: accessOf(role, meta.description) };
  });
}

/** The mean of the first-turn tokens (`spawnTokens`) of the `runs` that have them; null when none has. */
function spawnMean(runs) {
  const found = runs.map((r) => r.spawnTokens).filter((x) => Number.isFinite(x));
  return found.length > 0 ? mean(found) : null;
}

/**
 * The numbers of each rung of `model`, lowest effort first: the tickets that landed there (only with `landed`,
 * the tiers at which the tickets landed), the rounds with a verdict and those that passed, and the mean cost of
 * an agent run (null with no run).
 */
function rungsOf(model, { runs, closed, landed }) {
  return EFFORTS.map((effort) => {
    const mine = runs.filter((r) => sameTier(r.model, model) && same(r.effort, effort));
    const rounds = closed.filter((R) => sameTier(R.tier?.model, model) && same(R.tier.effort, effort));
    const here = landed
      ? { landed: landed.filter((t) => sameTier(t.model, model) && same(t.effort, effort)).length }
      : {};
    return Object.assign({ effort }, here, {
      passed: rounds.filter((R) => R.verdict === 'pass').length,
      rounds: rounds.length,
      meanCost: mine.length > 0 ? mean(mine.map((r) => num(r.costUsd))) : null,
    });
  });
}

/** The tickets and their mean cost of each unit that a ticket of `tickets` ran with, by unit name. */
function unitStats(tickets) {
  const groups = Map.groupBy(
    tickets.filter((T) => T.unit),
    (T) => T.unit,
  );
  return Object.fromEntries(
    Array.from(groups, ([unit, list]) => [
      unit,
      { tickets: list.length, meanCost: mean(list.map((T) => num(T.cost))) },
    ]),
  );
}

/** The last round of a ticket. */
const last = (T) => T.rounds.at(-1);

/**
 * What the `tickets` (`ticketsOf`) of the Provider `active` say as of `now`: the first rounds of those that
 * started in the 30 days (`started`), the tiers at which those that landed did (`landed`), the count that
 * stopped after the last rung (`stopped`) and the numbers of the units. A ticket counts by its last round: one
 * with no round has no time, and is left out.
 */
function ticketStats(tickets, active, now) {
  const mine = tickets.filter((T) => providerOf(T) === active && T.rounds.length > 0);
  const ran = recent(mine, (T) => last(T).startedAt, now);
  const done = ran.filter((T) => T.phase === 'done' && last(T).verdict === 'pass');
  return {
    started: recent(mine, (T) => T.rounds[0].startedAt, now),
    landed: done.map((T) => last(T).tier).filter(Boolean),
    stopped: ran.filter((T) => T.phase === 'exhausted').length,
    units: unitStats(ran),
  };
}

const rank = (role) => {
  const i = ROLE_ORDER.indexOf(role);
  return i === -1 ? ROLE_ORDER.length : i;
};

/**
 * The roster of the agents as of `now`: `roles` from the agent definitions with the runs, mean time, mean cost,
 * mean `compactions` per run and mean `spawnTokens` (the tokens of the first turn; null when no record has
 * them) of each role over 30 days, and its `definition` name (`orchestrator` for the orchestrator); `models` with the mean cost per agent run, the round pass rate (`passed` of
 * `rounds`, the rounds with a verdict) and the "Plan it when" rubric. A pinned role has its model in `pinned`.
 * Only the records and rounds of the active `provider` count; one with no provider is the default Provider.
 * Each model has its `tier` ('tier1' | 'tier2' | 'tier3'), its `model` ('Tier 1' to 'Tier 3') and its `rungs`, one per effort: `{ effort, passed,
 * rounds, meanCost }` (`meanCost` is null with no run at the rung).
 * With `tickets`, each rung also has `landed` (the tickets that landed there), each model has `starts` (the
 * tickets whose first round ran on it: the planned model they started at), and the roster has `stopped` (the
 * tickets that stopped after the last rung) and `units` (`{ tickets, meanCost }` by unit name, for each unit a
 * ticket ran with).
 * `baseDeny` and `baseTools` are the deny rules and the tools that the runner gives every swarm agent.
 * @param {{ root: string, usage: object[], history: object[], now: Date, provider?: string, tickets?: object[] }}
 *   opts `usage` are the records of `usage.jsonl`, `history` the rounds of every ticket (`roundsOf`), `tickets`
 *   the tickets of the runs (`ticketsOf`)
 */
export function roster({ root, usage, history, now, provider, tickets, read = readJson }) {
  const active = provider || DEFAULT_PROVIDER;
  const pins = read(path.join(root, 'docs', 'agents', 'board.json'))?.swarm?.roleModels ?? {};
  const runs = recent(usage, (r) => r.t, now).filter((r) => providerOf(r) === active);
  const rounds = recent(history, (R) => R.startedAt, now).filter((R) => providerOf(R) === active);
  const rubric = planWhenOf(readText(path.join(root, RUBRIC)) || readText(path.join(root, RUBRIC_FALLBACK)));
  const roles = definitions(root)
    .toSorted((a, b) => rank(a.role) - rank(b.role) || a.role.localeCompare(b.role))
    .map(({ role, definition, file, description, access }) => {
      const mine = runs.filter((r) => r.role === role);
      return {
        role,
        definition,
        description,
        access,
        pinned: pins[role] ?? null,
        file,
        runs: mine.length,
        meanMs: mean(mine.map((r) => num(r.durationMs))),
        meanCost: mean(mine.map((r) => num(r.costUsd))),
        compactions: mean(mine.map((r) => num(r.compactions))),
        spawnTokens: spawnMean(mine),
      };
    });
  const counted = tickets ? ticketStats(tickets, active, now) : null;
  const finished = rounds.filter((R) => R.verdict !== 'running');
  const models = MODEL_ORDER.map((model) => {
    const mine = runs.filter((r) => sameTier(r.model, model));
    const closed = finished.filter((R) => sameTier(R.tier?.model, model));
    const starts = counted
      ? { starts: counted.started.filter((T) => sameTier(T.rounds[0].tier?.model, model)).length }
      : {};
    return Object.assign(starts, {
      model: tierTitle(model),
      tier: model,
      meanCost: mean(mine.map((r) => num(r.costUsd))),
      passed: closed.filter((R) => R.verdict === 'pass').length,
      rounds: closed.length,
      planWhen: rubric[model] ?? '',
      rungs: rungsOf(model, { runs: mine, closed, landed: counted?.landed }),
    });
  });
  return {
    roles,
    models,
    ...(counted && { stopped: counted.stopped, units: counted.units }),
    baseDeny: [...AGENT_DENY],
    baseTools: AGENT_TOOLS.split(','),
  };
}
