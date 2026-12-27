import path from 'node:path';
import { bundledAgents } from '../../agent-streams/agent-files/agent-files.mjs';
import { roundHistory } from './webui-history.mjs';
import { listFiles, readJson, readText } from '../../runner/interface-files.mjs';
import { EFFORTS, TIERS, tierKey, tierTitle } from '../../runner/interface-ladder.mjs';
import { AGENT_DENY, AGENT_TOOLS, DEFAULT_PROVIDER } from '../../providers/index.mjs';

const DAY = 24 * 3600e3;
const WINDOW = 30 * DAY;
const ROLE_ORDER = ['coder', 'tester', 'reviewer', 'merger', 'optimizer', 'orchestrator'];
const MODEL_ORDER = TIERS;
const ORCHESTRATOR = 'orchestrate-parent';
const RUBRIC = 'update-gh-board';
const SKILL_DIRS = ['.claude/skills', 'skills'];
const BUNDLED_SKILLS = path.resolve(import.meta.dirname, '..', '..', '..');

function skillFile(root, skill) {
  const file = SKILL_DIRS.map((dir) => `${dir}/${skill}/SKILL.md`).find((one) => readText(path.join(root, one)));
  return file
    ? { file, full: path.join(root, file) }
    : { file: `${SKILL_DIRS[0]}/${skill}/SKILL.md`, full: path.join(BUNDLED_SKILLS, skill, 'SKILL.md'), bundled: true };
}

export const roundsOf = (runs) =>
  runs.flatMap((r) =>
    Object.values(r.tickets).flatMap((T) =>
      roundHistory(T).map((R) => Object.assign({}, R, { provider: r.providerId ?? null })),
    ),
  );

const UNIT_LINE = /^(?:profile (?<unit>[^\s,]+)|Tests: none, no tester(?: \(profile (?<builtin>[^)]+)\))?)/u;
const DEFAULT_UNIT = 'default';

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
const sameTier = (a, tier) => tierKey(a) === tier;
const providerOf = (x) => x.provider || DEFAULT_PROVIDER;

const recent = (items, at, now) =>
  items.filter((x) => {
    const ms = Date.parse(at(x));
    return ms > now.getTime() - WINDOW && ms <= now.getTime();
  });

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

function planWhenOf(text) {
  const rows = text
    .split(/\r?\n/u)
    .map((line) => /^\|\s*(?<model>[A-Za-z][\w ]*?)\s*\|(?<when>.*)\|\s*$/u.exec(line)?.groups)
    .filter(Boolean);
  return Object.fromEntries(rows.map((r) => [tierKey(r.model) ?? r.model, r.when.trim()]));
}

function accessOf(role, description = '') {
  if (role === 'orchestrator') {
    return 'repo root, no worktree';
  }
  return /read-only/iu.test(description) ? 'read-only' : 'own worktree';
}

export function definitions(root) {
  const files = new Map([
    ...bundledAgents().map(({ name, full }) => [
      `${name}.md`,
      { file: `.claude/agents/${name}.md`, full, bundled: true },
    ]),
    ...['agents', '.claude/agents'].flatMap((dir) =>
      listFiles(path.join(root, dir)).map((name) => [
        name,
        { file: `${dir}/${name}`, full: path.join(root, dir, name) },
      ]),
    ),
  ]);
  const agents = [...files]
    .map(([name, at]) => ({ definition: /^(?<name>swarm-.+)\.md$/u.exec(name)?.groups.name, at }))
    .filter((d) => d.definition)
    .map(({ definition, at }) => ({ role: definition.slice('swarm-'.length), definition, at }));
  const all = [...agents, { role: 'orchestrator', definition: 'orchestrator', at: skillFile(root, ORCHESTRATOR) }];
  return all.map(({ role, definition, at }) => {
    const { description = '' } = frontmatter(readText(at.full));
    const { file, full, bundled = false } = at;
    return { role, definition, file, full, bundled, description, access: accessOf(role, description) };
  });
}

function spawnMean(runs) {
  const found = runs.map((r) => r.spawnTokens).filter((x) => Number.isFinite(x));
  return found.length > 0 ? mean(found) : null;
}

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

const last = (T) => T.rounds.at(-1);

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

export function roster({ root, usage, history, now, provider, tickets, read = readJson }) {
  const active = provider || DEFAULT_PROVIDER;
  const pins = read(path.join(root, 'docs', 'agents', 'board.json'))?.swarm?.roleModels ?? {};
  const runs = recent(usage, (r) => r.t, now).filter((r) => providerOf(r) === active);
  const rounds = recent(history, (R) => R.startedAt, now).filter((R) => providerOf(R) === active);
  const rubric = planWhenOf(readText(skillFile(root, RUBRIC).full));
  const roles = definitions(root)
    .toSorted((a, b) => rank(a.role) - rank(b.role) || a.role.localeCompare(b.role))
    .map(({ role, definition, file, bundled, description, access }) => {
      const mine = runs.filter((r) => r.role === role);
      return {
        role,
        definition,
        description,
        access,
        pinned: pins[role] ?? null,
        file,
        bundled,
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
