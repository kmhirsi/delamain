import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { addCost, loadSession, patchSession, PlanError } from './webui-plan.mjs';
import { mockupFile } from './webui-mockups.mjs';
import { runTurn } from './webui-plan-turn.mjs';

export const KINDS = ['present', 'absent', 'layout', 'look'];
export const RELATIONS = ['same-row', 'above', 'inside', 'no-overflow', 'no-overlap', 'min-size'];
const NEEDS_B = new Set(['above', 'inside', 'no-overlap']);
const FENCE = /```(?:json)?\s*\n([\s\S]*?)```/iu;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isCount = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

function selectorErrors(sel, where) {
  if (!isObject(sel)) {
    return [`${where}: the selector is not an object`];
  }
  const errors = [];
  if (typeof sel.role !== 'string' || sel.role === '') {
    errors.push(`${where}: the selector has no role`);
  }
  if (sel.name !== undefined && typeof sel.name !== 'string') {
    errors.push(`${where}: the name of the selector is not a text`);
  }
  if (sel.within !== undefined) {
    errors.push(
      ...(isObject(sel.within)
        ? selectorErrors(sel.within, `${where}.within`)
        : [`${where}: within is not a selector`]),
    );
  }
  return errors;
}

function layoutErrors(check, where) {
  if (!RELATIONS.includes(check.relation)) {
    return [`${where}: unknown relation "${check.relation}"`];
  }
  const errors = [];
  if (NEEDS_B.has(check.relation)) {
    errors.push(
      ...(check.b === undefined ? [`${where}: ${check.relation} needs b`] : selectorErrors(check.b, `${where}.b`)),
    );
  }
  if (
    check.relation === 'min-size' &&
    !(isObject(check.min) && isCount(check.min.width) && isCount(check.min.height))
  ) {
    errors.push(`${where}: min-size needs min with a width and a height`);
  }
  return errors;
}

export function checksErrors(checks) {
  if (!Array.isArray(checks)) {
    return ['The checks are not a list'];
  }
  const errors = [];
  const seen = new Set();
  checks.forEach((check, i) => {
    if (!isObject(check)) {
      errors.push(`check ${i + 1}: not an object`);
      return;
    }
    const where = `check ${typeof check.id === 'string' && check.id ? check.id : i + 1}`;
    if (typeof check.id !== 'string' || check.id === '') {
      errors.push(`${where}: no id`);
    } else if (seen.has(check.id)) {
      errors.push(`${where}: duplicate id`);
    } else {
      seen.add(check.id);
    }
    if (!KINDS.includes(check.kind)) {
      errors.push(`${where}: unknown kind "${check.kind}"`);
      return;
    }
    if (typeof check.text !== 'string' || check.text === '') {
      errors.push(`${where}: no text`);
    }
    if (check.kind !== 'look') {
      errors.push(...selectorErrors(check.a, `${where}.a`));
    }
    if (check.kind === 'layout') {
      errors.push(...layoutErrors(check, where));
    }
  });
  return errors;
}

const roots = (sel) => (sel ? [`${sel.role}|${sel.name ?? ''}`, ...roots(sel.within)] : []);
const selectorsOf = (check) => [check.a, check.b].filter(Boolean);

export function keepEdits(oldChecks, newChecks, edited) {
  const ids = new Set(edited ?? []);
  const fresh = newChecks ?? [];
  const known = new Set(fresh.flatMap((c) => selectorsOf(c).flatMap((s) => roots(s).slice(0, 1))));
  const applies = (c) => selectorsOf(c).every((s) => known.has(roots(s)[0]));
  const dropped = [];
  const kept = new Map();
  for (const old of oldChecks ?? []) {
    if (!ids.has(old.id)) {
      continue;
    }
    if (old.kind === 'look' || applies(old)) {
      kept.set(old.id, old);
    } else {
      dropped.push(old.id);
    }
  }
  const checks = fresh.map((c) => kept.get(c.id) ?? c);
  for (const [id, old] of kept) {
    if (!fresh.some((c) => c.id === id)) {
      checks.push(old);
    }
  }
  return { checks, dropped };
}

function checksOf(text) {
  const s = String(text ?? '');
  for (const raw of [s.match(FENCE)?.[1], s]) {
    try {
      const parsed = JSON.parse(raw ?? '');
      const list = Array.isArray(parsed) ? parsed : parsed?.checks;
      if (Array.isArray(list)) {
        return list;
      }
    } catch {}
  }
  return null;
}

function approveMessage({ screen, version, html, errors }) {
  const parts = [
    `Write the checks of version ${version} of the mockup "${screen}". Answer with one json fence: a list of checks.`,
    'A check has id, kind (present, absent, layout, look), text; for present, absent and layout a selector a ' +
      '{ role, name?, within? } (final * in name matches the start); layout also has relation (same-row, above, inside, ' +
      'no-overflow, no-overlap, min-size), b for above, inside and no-overlap, and min { width, height } for min-size.',
  ];
  if (errors?.length) {
    parts.push(
      `YOUR LAST CHECKS WERE REFUSED. Answer once more without these:\n${errors.map((e) => `- ${e}`).join('\n')}`,
    );
  }
  parts.push(`MOCKUP HTML:\n${html}`);
  return parts.join('\n\n');
}

async function asked(ctx, sessionId, input) {
  const turn = await runTurn(ctx, sessionId, approveMessage(input));
  const list = checksOf(turn.result?.result);
  return {
    list,
    errors: list ? checksErrors(list) : ['The answer has no json fence with a list of checks.'],
    sessionId: turn.sessionId ?? null,
    cost: Number(turn.result?.total_cost_usd) || 0,
  };
}

const writing = new Map();
const refused = new Map();
const keyOf = (id, screen) => `${id}/${screen}`;

export function checkingOf(session, screen) {
  const key = keyOf(session.id, screen);
  const approved = session.approved?.[screen] ?? null;
  const unwritten =
    approved !== null && Object.hasOwn(session.checked ?? {}, screen) && session.checked[screen] !== approved;
  const busy = unwritten && writing.get(key) === approved;
  return {
    checking: busy,
    checksMissing: unwritten && !busy,
    checksError: unwritten ? (refused.get(key) ?? null) : null,
  };
}

async function writeChecks({ home, root, id, screen, version, html, spawn, cfg }) {
  const session = loadSession({ home, id });
  const ctx = { root: root ?? session.root, spawn, cfg, provider: session.provider ?? undefined, role: 'designer' };
  const first = await asked(ctx, null, { screen, version, html, errors: [] });
  const second =
    first.errors.length > 0 ? await asked(ctx, first.sessionId, { screen, version, html, errors: first.errors }) : null;
  const { list, errors } = second ?? first;
  const cost = first.cost + (second?.cost ?? 0);
  addCost({ home, id, usd: cost });
  if (errors.length > 0) {
    throw Object.assign(new PlanError(422, `The checks were refused: ${errors.join('; ')}.`), { errors });
  }
  const now = loadSession({ home, id });
  const { checks, dropped } = keepEdits(now.checks?.[screen], list, now.checkEdits?.[screen]);
  if (now.approved?.[screen] === version) {
    patchSession({
      home,
      id,
      patch: (s) => ({
        checked: { ...s.checked, [screen]: version },
        checks: { ...s.checks, [screen]: checks },
        checkDropped: { ...s.checkDropped, [screen]: dropped },
      }),
      revision: { by: 'designer', what: `Wrote the checks of ${screen} v${version}`, costUsd: cost, parts: ['ui'] },
    });
  }
  return { checks, dropped };
}

export function startApproval({ home = homedir(), root, id, screen, version, spawn, cfg }) {
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  const file = mockupFile({ home, id, screen, v: version, kind: 'html' });
  if (!file) {
    throw new PlanError(404, 'No such mockup version.');
  }
  const key = keyOf(id, screen);
  const at = Number(version);
  if (writing.get(key) === at) {
    throw new PlanError(409, `The checks of ${screen} v${at} are being written.`);
  }
  const html = readFileSync(file, 'utf8');
  const again = session.approved?.[screen] === at;
  patchSession({
    home,
    id,
    patch: (s) => ({ approved: { ...s.approved, [screen]: at }, checked: { ...s.checked, [screen]: null } }),
    revision: again ? null : { by: 'you', what: `Approved ${screen} v${at}`, costUsd: 0, parts: ['ui'] },
  });
  writing.set(key, at);
  refused.delete(key);
  const written = writeChecks({ home, root, id, screen, version: at, html, spawn, cfg })
    .catch((error) => {
      if (writing.get(key) === at) {
        refused.set(key, error.message);
      }
      throw error;
    })
    .finally(() => {
      if (writing.get(key) === at) {
        writing.delete(key);
      }
    });
  return { written };
}

export async function approve(input) {
  const out = await startApproval(input).written;
  return out;
}

export function saveChecks({ home = homedir(), id, screen, checks }) {
  const errors = checksErrors(checks);
  if (errors.length > 0) {
    return { errors };
  }
  patchSession({
    home,
    id,
    patch: (s) => {
      const before = new Map((s.checks?.[screen] ?? []).map((c) => [c.id, JSON.stringify(c)]));
      const edited = new Set(s.checkEdits?.[screen] ?? []);
      for (const c of checks) {
        if (before.get(c.id) !== JSON.stringify(c)) {
          edited.add(c.id);
        }
      }
      return {
        checks: { ...s.checks, [screen]: checks },
        checkEdits: { ...s.checkEdits, [screen]: [...edited] },
        checkDropped: { ...s.checkDropped, [screen]: [] },
      };
    },
  });
  return { checks };
}
