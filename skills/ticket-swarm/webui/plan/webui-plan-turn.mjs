import path from 'node:path';
import { configPath, loadConfig } from '../../../update-gh-board/board.mjs';
import { SERVER, TOOL } from '../../mcp/plan-mcp.mjs';
import { FINDINGS_COMMAND } from '../../health/index.mjs';
import { FINDING_TOOLS } from '../../mcp/finding-tools.mjs';
import { getProvider, providerEnv } from '../../providers/index.mjs';
import { readJson, knownUnits } from '../../runner/interface-files.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';
import { nameField } from './plan-name.mjs';
import { SHOWS } from './plan-stations.mjs';
import { recordQuietly } from '../../agent-streams/usage/ledger.mjs';
import { sizeOfAll } from '../pet/chat-size.mjs';
import { turnCost } from '../../agent-streams/usage/session-cost.mjs';

export const PLAN_MODEL = 'tier3';
export const TURN_MS = 30 * 60e3;
export const ID = /^[\w-]{1,64}$/u;
const PLAN_SERVER = path.join(import.meta.dirname, '../..', 'mcp', 'plan-mcp.mjs');

const planOf = (root) => ({
  server: SERVER,
  tool: TOOL,
  more: FINDING_TOOLS,
  command: { command: process.execPath, args: [PLAN_SERVER, path.resolve(root ?? '.'), FINDINGS_COMMAND] },
});

export function readBoardConfig(root) {
  if (!root) {
    return {};
  }
  try {
    return loadConfig(root);
  } catch {
    return readJson(configPath(root)) ?? {};
  }
}

export function unitPrompt(root) {
  const lines = (knownUnits(root) ?? []).map(({ name, about, when }) =>
    [`- ${name}`, about && `: ${about}`, when && ` (when: ${when})`].filter(Boolean).join(''),
  );
  if (lines.length === 0) {
    return '';
  }
  return [
    'UNITS:',
    'A ticket can name, in "unit", the unit of the pipeline that runs it. Give it only when one fits.',
    ...lines,
    '',
    '',
  ].join('\n');
}

function isPlanTool(name, tool) {
  if (typeof name !== 'string' || !name) {
    return false;
  }
  return name === tool || name.endsWith(`__${tool}`);
}

export function withStatus(decisions) {
  const settled = new Set(decisions.filter((d) => d.answer !== null).map((d) => d.id));
  const known = new Set(decisions.map((d) => d.id));
  return decisions.map((d) => {
    if (d.answer !== null) {
      return { ...d, status: 'settled' };
    }
    if (d.lookup) {
      return { ...d, status: 'lookup' };
    }
    const open = d.after.some((p) => known.has(p) && !settled.has(p));
    return { ...d, status: open ? 'locked' : 'asking' };
  });
}

export function after(decisions, ids) {
  const found = new Set();
  let next = [...ids];
  while (next.length > 0) {
    const from = new Set(next);
    next = decisions.filter((d) => !found.has(d.id) && d.after.some((p) => from.has(p))).map((d) => d.id);
    for (const id of next) {
      found.add(id);
    }
  }
  return found;
}

export const clear = (decisions, ids) =>
  decisions.map((d) =>
    ids.has(d.id)
      ? {
          ...d,
          answer: null,
          extra: undefined,
          attach: undefined,
          changed: undefined,
          again: d.again || (d.answer !== null && !d.lookup) || undefined,
        }
      : d,
  );

const asText = (value) => (typeof value === 'string' ? value : '');
const SECTION_MAX = 80;
const strings = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []);

function decisionOf(raw, lookup, round) {
  const found = lookup && typeof raw.answer === 'string' ? raw.answer : null;
  const section = asText(raw.section).trim().slice(0, SECTION_MAX);
  return {
    id: String(raw.id),
    question: String(raw.question ?? raw.text ?? ''),
    recommended: typeof raw.recommended === 'string' ? raw.recommended : null,
    options: strings(raw.options),
    answer: found,
    after: strings(raw.after ?? raw.parents),
    status: 'asking',
    round,
    ...(section && { section }),
    ...(lookup && { lookup: true }),
  };
}

export function draftOf(raw) {
  const list = Array.isArray(raw.tickets) ? raw.tickets : [];
  const tickets = list.map((t) => ({
    id: String(t?.id ?? ''),
    title: asText(t?.title),
    body: asText(t?.body),
    model: asText(t?.model),
    why: asText(t?.why),
    blockedBy: strings(t?.blockedBy),
    from: { sections: strings(t?.from?.sections), decisions: strings(t?.from?.decisions) },
  }));
  for (const [i, ticket] of tickets.entries()) {
    if (asText(list[i]?.unit)) {
      ticket.unit = list[i].unit;
    }
    for (const key of ['files', 'screens']) {
      const named = strings(list[i]?.[key]);
      if (named.length > 0) {
        ticket[key] = named;
      }
    }
  }
  const shows = SHOWS.includes(raw.shows) ? { shows: raw.shows } : {};
  return { title: asText(raw.title), body: asText(raw.body), ...shows, tickets };
}

const ticketText = ({ title, body, model, unit, why, blockedBy, from, files = [], screens = [] }) =>
  JSON.stringify([title, body, model, unit ?? '', why, blockedBy, from, files, screens]);
const sameTicket = (a, b) => ticketText(a) === ticketText(b);

function withSuggestions(old, next, edited) {
  if (!old || edited.size === 0) {
    return next;
  }
  const before = new Map((old.tickets ?? []).map((t) => [t.id, t]));
  const tickets = next.tickets.map((t) => {
    const was = before.get(t.id);
    if (!was || !edited.has(t.id)) {
      return t;
    }
    const { suggestion: _drop, ...kept } = was;
    return sameTicket(kept, t) ? kept : { ...kept, suggestion: { by: 'session', ticket: t } };
  });
  const left = [...edited].filter((id) => before.has(id) && !next.tickets.some((t) => t.id === id));
  return { ...next, tickets: [...tickets, ...left.map((id) => before.get(id))] };
}

const linked = (a, b) => a.blockedBy.includes(b.id) || b.blockedBy.includes(a.id);

function splitOff(old, found, targets) {
  const known = new Set(old.map((t) => t.id));
  const fresh = [...found.values()].filter((t) => t.id && !known.has(t.id));
  const [first] = targets.keys();
  const hostOf = new Map();
  for (const id of targets.keys()) {
    const queue = found.has(id) ? [found.get(id)] : [];
    for (const at of queue) {
      for (const t of fresh.filter((f) => !hostOf.has(f.id) && linked(at, f))) {
        hostOf.set(t.id, id);
        queue.push(t);
      }
    }
  }
  const addedTo = Map.groupBy(fresh, (t) => hostOf.get(t.id) ?? first);
  const waiting = (id) => {
    const mine = new Set((addedTo.get(id) ?? []).map((t) => t.id));
    const moved = old.filter((t) => !targets.has(t.id) && found.get(t.id)?.blockedBy.some((by) => mine.has(by)));
    return Object.fromEntries(moved.map((t) => [t.id, found.get(t.id).blockedBy]));
  };
  return (id) => (addedTo.has(id) ? { added: addedTo.get(id), waiting: waiting(id) } : null);
}

export function mergeFix(session, rounds, targets) {
  const found = new Map(
    rounds.flatMap((round) => (round?.draft ? draftOf(round.draft).tickets : [])).map((t) => [t.id, t]),
  );
  const merged = merge(
    session,
    rounds.map((round) => ({ ...round, draft: undefined })),
  );
  const splitOf = splitOff(merged.draft.tickets, found, targets);
  const tickets = merged.draft.tickets.map((t) => {
    const was = targets.get(t.id);
    const split = was ? splitOf(t.id) : null;
    const next = found.get(t.id) ?? (split ? was : null);
    return was && next && (split || !sameTicket(draftOf({ tickets: [was] }).tickets[0], next))
      ? { ...t, suggestion: { by: 'fix', ticket: next, ...split } }
      : t;
  });
  return { ...merged, draft: { ...merged.draft, tickets } };
}

export function merge(session, rounds, { edited } = {}) {
  const mine = new Set(edited ?? []);
  let { decisions, outline, draft = null, name = null } = session;
  for (const round of rounds) {
    name ??= nameField(round?.name);
    const number = Math.max(0, ...decisions.map((d) => d.round ?? 1)) + 1;
    const raws = [
      ...(Array.isArray(round?.questions) ? round.questions : []).map((q) => decisionOf(q, false, number)),
      ...(Array.isArray(round?.lookups) ? round.lookups : []).map((q) => decisionOf(q, true, number)),
    ].filter((d) => ID.test(d.id) && d.question);
    for (const d of raws) {
      const at = decisions.findIndex((old) => old.id === d.id);
      const { section, again } = decisions[at] ?? {};
      decisions =
        at === -1
          ? [...decisions, d]
          : decisions.with(at, { ...(section && { section }), ...(again && !d.lookup && { again }), ...d });
    }
    if (Array.isArray(round?.outline)) {
      ({ outline } = round);
    }
    if (round?.draft && typeof round.draft === 'object') {
      const said = draft?.shows ? { shows: draft.shows } : {};
      draft = withSuggestions(draft, { ...said, ...draftOf(round.draft) }, mine);
    }
  }
  return { ...session, ...(name && { name }), decisions: withStatus(decisions), outline, draft };
}

export function readStream(text, tool = TOOL) {
  const rounds = [];
  const reads = [];
  let sessionId = null;
  let result = null;
  for (const line of String(text ?? '').split(/\r?\n/u)) {
    let value = null;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof value?.session_id === 'string' && value.session_id) {
      sessionId = value.session_id;
    }
    if (value?.type === 'assistant') {
      const uses = (value.message?.content ?? []).filter((c) => c?.type === 'tool_use');
      rounds.push(...uses.filter((c) => isPlanTool(c.name, tool)).map((c) => c.input));
      reads.push(
        ...uses
          .filter((c) => c.name === 'Read' && typeof c.input?.file_path === 'string')
          .map((c) => c.input.file_path),
      );
    } else if (value?.type === 'result') {
      result = value;
    }
  }
  return { rounds, sessionId, result, reads };
}

export function planArgv(sessionId, cfg, opts) {
  const provider = getProvider(cfg, opts?.provider);
  const { server, tool, more = [], command } = opts?.tool ?? planOf(opts?.root);
  return provider.planArgs({
    sessionId,
    model: provider.mapModel(opts?.model ?? PLAN_MODEL, cfg),
    effort: opts?.effort ?? null,
    window: opts?.window,
    cfg,
    root: opts?.root,
    server,
    planTool: `mcp__${server}__${tool}`,
    moreTools: more.map((name) => `mcp__${server}__${name}`),
    mcpServers: { [server]: command },
  });
}

function providerBin(provider, cfg) {
  try {
    return provider.findBin(cfg);
  } catch {
    return provider.id;
  }
}

function planEnv() {
  const env = { ...process.env, SWARM_HEADLESS: '1' };
  delete env.CLAUDE_CODE_ENTRYPOINT;
  return env;
}

export const plannedBy = ({ model, effort } = {}) => ({ model: model ?? PLAN_MODEL, effort: effort ?? null });

function withOwnCost(root, provider, resumed, turn) {
  const total = turn.result?.total_cost_usd;
  if (!provider.capabilities?.runningCost || typeof total !== 'number') {
    return turn;
  }
  const own = turnCost(root, { resumed, session: turn.sessionId, total });
  return { ...turn, result: { ...turn.result, total_cost_usd: own } };
}

function eventOf(line) {
  try {
    return line.trim() ? JSON.parse(line) : null;
  } catch {
    return null;
  }
}

export async function runTurn(
  {
    root,
    spawn,
    cfg,
    provider: asked,
    planned = plannedBy(),
    extra = '',
    ms = TURN_MS,
    tool = planOf(root),
    signal,
    onRounds,
    onReads,
    onEvent,
    role = 'planner',
  },
  sessionId,
  message,
) {
  const resolvedCfg = cfg ?? readBoardConfig(root);
  const provider = getProvider(resolvedCfg, asked);
  const bin = providerBin(provider, resolvedCfg);
  try {
    provider.preparePlan?.({ root, name: tool.server, server: tool.command });
  } catch (error) {
    return { rounds: [], sessionId: null, result: { is_error: true, result: error.message } };
  }
  const argv = planArgv(sessionId, resolvedCfg, {
    provider: provider.id,
    root,
    tool,
    ...planned,
    window: sizeOfAll(root),
  });
  const read = (text) =>
    provider.readPlanStream?.(text, {
      server: tool.server,
      tool: tool.tool,
      model: planned.model,
      cfg: resolvedCfg,
    }) ?? readStream(text, tool.tool);
  const env = providerEnv(provider, planEnv());
  return new Promise((settle) => {
    let out = '';
    let recorded = false;
    const resolve = (given) => {
      if (recorded) {
        return;
      }
      recorded = true;
      const turn = withOwnCost(root, provider, sessionId, given);
      if (out) {
        const usd = turn.result?.total_cost_usd;
        recordQuietly(root, { provider, cfg: resolvedCfg, out, usd, role, key: 'webui', model: planned.model });
      }
      settle(turn);
    };
    let ended = 0;
    let timer = null;
    const end = () => {
      ended += 1;
      if (ended === 2) {
        clearTimeout(timer);
        resolve(read(out));
      }
    };
    const options = { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env };
    const child = spawn(bin, argv, options);
    const stop = () => {
      clearTimeout(timer);
      child.kill?.();
      resolve({ ...read(out), stopped: true });
    };
    if (signal?.aborted) {
      stop();
    }
    signal?.addEventListener?.('abort', stop, { once: true });
    timer = setTimeout(() => {
      child.kill?.();
      resolve({ ...read(out), timedOut: true });
    }, ms);
    timer.unref?.();
    let shown = 0;
    let armed = false;
    let looked = 0;
    const look = () => {
      const upTo = out.lastIndexOf('\n') + 1;
      const { reads } = readStream(out.slice(looked, upTo), tool.tool);
      looked = upTo;
      if (reads.length > 0) {
        onReads(reads);
      }
    };
    let told = 0;
    const tell = () => {
      const upTo = out.lastIndexOf('\n') + 1;
      const events = out.slice(told, upTo).split('\n').map(eventOf).filter(Boolean);
      told = upTo;
      for (const event of events) {
        onEvent(event);
      }
    };
    child.stdout?.on?.('data', (chunk) => {
      const text = String(chunk);
      out += text;
      if (onEvent && text.includes('\n')) {
        tell();
      }
      if (onReads && text.includes('\n')) {
        look();
      }
      armed ||= out.includes(tool.server, Math.max(0, out.length - text.length - tool.server.length));
      if (onRounds && armed) {
        try {
          const { rounds } = read(out);
          if (rounds.length > shown) {
            shown = rounds.length;
            armed = false;
            onRounds(rounds);
          }
        } catch {}
      }
    });
    child.stdout?.on?.('end', end);
    child.stderr?.resume?.();
    child.once?.('close', end);
    child.once?.('error', (error) => {
      clearTimeout(timer);
      resolve({ ...read(out), result: { type: 'result', is_error: true, result: error.message } });
    });
    child.stdin?.on?.('error', () => {});
    const said = `${message}${extra}`;
    child.stdin?.end?.(provider.planInput?.(said) ?? said);
  });
}

export const STOPPED = 'You stopped the planner. What the plan had before is kept.';

export class TurnError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'TurnError';
    this.status = status;
  }
}

export function turnText({ result, timedOut }) {
  const failed = !result || result.is_error || result.status === 'error' || result.status === 'failed' || result.error;
  const text = typeof result?.result === 'string' ? result.result.trim() : '';
  if (failed && timedOut) {
    throw new TurnError(502, 'The turn took too long and was stopped.');
  }
  if (failed) {
    const detail = text || result?.error?.message || (typeof result?.error === 'string' ? result.error : '');
    throw new TurnError(502, `The turn failed${detail ? `: ${detail.slice(0, 300)}` : ''}.`);
  }
  return text;
}

export function sessionRoute(run) {
  const running = new Set();
  return async (req, res) => {
    try {
      guard(req);
      const body = await readBody(req);
      const session = typeof body?.id === 'string' ? body.id : null;
      if (session && running.has(session)) {
        reply(res, 409, { error: 'A turn of this session still runs.' });
        return;
      }
      if (session) {
        running.add(session);
      }
      try {
        reply(res, 200, await run(body));
      } finally {
        running.delete(session);
      }
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}
