// One turn of a plan session (SPEC 5.5): the provider CLI arguments, the run, the read of its stream, and the
// decisions with their status. The session can read the code, but it cannot change the repo or the tracker.
import path from 'node:path';
import { configPath, loadConfig } from '../../../update-gh-board/board.mjs';
import { PLAN_TOOL, SERVER, TOOL } from '../../mcp/plan-mcp.mjs';
import { getProvider, providerEnv } from '../../providers/index.mjs';
import { readJson, knownUnits } from '../../runner/interface-files.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';

const PLAN_MODEL = 'tier3';
/** The longest a turn may run. */
const TURN_MS = 30 * 60e3;
export const ID = /^[\w-]{1,64}$/u;
const PLAN_SERVER = {
  command: process.execPath,
  args: [path.join(import.meta.dirname, '../..', 'mcp', 'plan-mcp.mjs')],
};
/** Load board config for `root`, falling back to raw JSON or `{}` when `board.json` is absent or minimal. */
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

/** The part of the planner prompt that lists the units of the pipeline of `root`; empty with none. */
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

/** The tool of a plan turn: the name of its MCP server, the name of the tool, and the command of the server. */
const PLAN = { server: SERVER, tool: TOOL, command: PLAN_SERVER };

/** Whether `name` is the tool `tool`, bare or with the name of its MCP server before it. */
function isPlanTool(name, tool) {
  if (typeof name !== 'string' || !name) {
    return false;
  }
  return name === tool || name.endsWith(`__${tool}`);
}

/** Each decision gets its status from its answer and the answers of the decisions it depends on. */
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

/** The ids of the decisions after `ids`: each one that depends on them, also through other decisions. */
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

export const clear = (decisions, ids) => decisions.map((d) => (ids.has(d.id) ? { ...d, answer: null } : d));
const strings = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []);

/** The decision of one question or lookup of the tool input. */
function decisionOf(raw, lookup, round) {
  const found = lookup && typeof raw.answer === 'string' ? raw.answer : null;
  return {
    id: String(raw.id),
    question: String(raw.question ?? raw.text ?? ''),
    recommended: typeof raw.recommended === 'string' ? raw.recommended : null,
    options: strings(raw.options),
    answer: found,
    after: strings(raw.after ?? raw.parents),
    status: 'asking',
    round,
    ...(lookup && { lookup: true }),
  };
}

const asText = (value) => (typeof value === 'string' ? value : '');

/** The ticket draft of the tool input, with each field of the right type; the publish checks its values. */
function draftOf(raw) {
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
  // Only a ticket with a unit has the field.
  for (const [i, ticket] of tickets.entries()) {
    if (asText(list[i]?.unit)) {
      ticket.unit = list[i].unit;
    }
  }
  return { title: asText(raw.title), body: asText(raw.body), tickets };
}

/** The fields of a draft ticket that a rewrite can change, as one text. */
const ticketText = ({ title, body, model, unit, why, blockedBy, from }) =>
  JSON.stringify([title, body, model, unit ?? '', why, blockedBy, from]);
const sameTicket = (a, b) => ticketText(a) === ticketText(b);

/**
 * Draft `next` where a ticket of `old` in `edited` keeps its text and gets the rewrite as its `suggestion`. An edited
 * ticket that the rewrite left out stays as it was.
 */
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

/**
 * The session with the rounds of a fix turn. The draft stays; each ticket of `targets` (id to the ticket as the turn
 * got it) that a round rewrote gets the rewrite as its pending `suggestion`.
 * @param {object} session
 * @param {object[]} rounds
 * @param {Map<string, object>} targets
 */
export function mergeFix(session, rounds, targets) {
  const found = new Map(
    rounds.flatMap((round) => (round?.draft ? draftOf(round.draft).tickets : [])).map((t) => [t.id, t]),
  );
  const merged = merge(
    session,
    rounds.map((round) => ({ ...round, draft: undefined })),
  );
  const tickets = merged.draft.tickets.map((t) => {
    const was = targets.get(t.id);
    const next = found.get(t.id);
    return was && next && !sameTicket(draftOf({ tickets: [was] }).tickets[0], next)
      ? { ...t, suggestion: { by: 'fix', ticket: next } }
      : t;
  });
  return { ...merged, draft: { ...merged.draft, tickets } };
}

/**
 * The session with the rounds of one turn: a question asked again loses its answer. Each decision gets the number
 * of the round that asked it last. The newest draft of a round replaces the one of the session; a ticket in
 * `edited` (ids of tickets that the owner edited) keeps its text and gets the rewrite as its `suggestion`.
 * @param {object} session
 * @param {object[]} rounds
 * @param {{ edited?: Iterable<string> }} [options]
 */
export function merge(session, rounds, { edited } = {}) {
  const mine = new Set(edited ?? []);
  let { decisions, outline, draft = null } = session;
  for (const round of rounds) {
    const number = Math.max(0, ...decisions.map((d) => d.round ?? 1)) + 1;
    const raws = [
      ...(Array.isArray(round?.questions) ? round.questions : []).map((q) => decisionOf(q, false, number)),
      ...(Array.isArray(round?.lookups) ? round.lookups : []).map((q) => decisionOf(q, true, number)),
    ].filter((d) => ID.test(d.id) && d.question);
    for (const d of raws) {
      const at = decisions.findIndex((old) => old.id === d.id);
      decisions = at === -1 ? [...decisions, d] : decisions.with(at, d);
    }
    if (Array.isArray(round?.outline)) {
      ({ outline } = round);
    }
    if (round?.draft && typeof round.draft === 'object') {
      draft = withSuggestions(draft, draftOf(round.draft), mine);
    }
  }
  return { ...session, decisions: withStatus(decisions), outline, draft };
}

/**
 * The calls of `tool` (the plan tool with none), the provider session id, the result and the files the turn read
 * (`reads`, as its Read calls name them) of the stream-json text of a turn.
 */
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

/**
 * The CLI arguments of a plan turn, from the adapter of the provider. The message goes in on stdin.
 * @param {string | null} sessionId the provider session to resume, or null for a new one
 * @param {object} [cfg] board config selecting the provider and model mapping
 * @param {{ provider?: string, root?: string, tool?: typeof PLAN }} [opts] `provider` is that of the session,
 *   `root` its repo, `tool` the tool of the turn (the plan tool with none)
 */
export function planArgv(sessionId, cfg, opts) {
  const provider = getProvider(cfg, opts?.provider);
  const { server, tool, command } = opts?.tool ?? PLAN;
  return provider.planArgs({
    sessionId,
    model: provider.mapModel(PLAN_MODEL, cfg),
    cfg,
    root: opts?.root,
    server,
    planTool: opts?.tool ? `mcp__${server}__${tool}` : PLAN_TOOL,
    mcpServers: { [server]: command },
  });
}

function providerBin(provider, cfg) {
  try {
    return provider.findBin(cfg);
  } catch {
    // The start then fails with the error of the system (or uses a fake spawn in tests).
    return provider.id;
  }
}

function planEnv() {
  const env = { ...process.env, SWARM_HEADLESS: '1' };
  delete env.CLAUDE_CODE_ENTRYPOINT;
  return env;
}

/**
 * Run one provider turn with `message` on stdin; resolves to `{ rounds, sessionId, result }`. A turn longer than
 * `ms` is killed and has `timedOut: true`. `tool` is the MCP tool the turn answers through: the plan tool with
 * none, and `rounds` are the inputs of its calls. When `signal` aborts, the turn is killed and resolves at once with
 * what its stream said so far and `stopped: true`.
 */
export async function runTurn(
  { root, spawn, cfg, provider: asked, ms = TURN_MS, tool = PLAN, signal },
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
  const argv = planArgv(sessionId, resolvedCfg, { provider: provider.id, root, tool });
  const read = (text) =>
    provider.readPlanStream?.(text, {
      server: tool.server,
      tool: tool.tool,
      model: PLAN_MODEL,
      cfg: resolvedCfg,
    }) ?? readStream(text, tool.tool);
  const env = providerEnv(provider, planEnv());
  return new Promise((resolve) => {
    let out = '';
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
    child.stdout?.on?.('data', (chunk) => {
      out += String(chunk);
    });
    child.stdout?.on?.('end', end);
    child.stderr?.resume?.();
    child.once?.('close', end);
    child.once?.('error', (error) => {
      clearTimeout(timer);
      resolve({ ...read(out), result: { type: 'result', is_error: true, result: error.message } });
    });
    child.stdin?.on?.('error', () => {
      // Provider CLI ended before it read the message: the result tells why.
    });
    child.stdin?.end?.(provider.planInput?.(message) ?? message);
  });
}

/** A turn that gave no answer: `status` is the HTTP status of the refusal. */
export class TurnError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'TurnError';
    this.status = status;
  }
}

/** The answer text of the turn `{ result, timedOut }` of `runTurn`; throws a `TurnError` when the turn failed. */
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

/**
 * The handler of a `POST` that runs one turn of a session: `run(body)` gives the reply. One turn runs at a time
 * for each session (`body.id`); a second one gets 409.
 * @param {(body: object) => Promise<object>} run
 */
export function sessionRoute(run) {
  /** The sessions whose turn runs now. */
  const running = new Set();
  return async (req, res) => {
    try {
      guard(req, `http://127.0.0.1:${req.socket.localPort}`);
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
