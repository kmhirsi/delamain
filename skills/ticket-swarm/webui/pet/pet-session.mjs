import { spawn as nodeSpawn } from 'node:child_process';
import { setSizeOfAll, sizeOf } from './chat-size.mjs';
import { pullDocs, syncDocs } from '../../private/sync.mjs';
import { refuseAntigravity, withGuards } from '../../private/guards.mjs';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { recordTurn, usageSince } from '../../agent-streams/usage/ledger.mjs';
import { FINDINGS_COMMAND, takeNotes } from '../../health/index.mjs';
import { THREAT_DOC } from '../../health/architecture/threat-model.mjs';
import { SERVER } from '../../mcp/home-mcp.mjs';
import { findAgy } from '../../providers/antigravity.mjs';
import { controlLine, findClaude, interruptLine, modeLine, modelLine } from '../../providers/claude.mjs';
import { takeAttack } from '../codebase/webui-codebase-attacks.mjs';
import { codebaseOf } from '../codebase/webui-codebase.mjs';
import { takeAudit } from '../codebase/webui-codebase-audits.mjs';
import { passportOf } from '../home/webui-passport.mjs';
import { ID, readBoardConfig } from '../plan/webui-plan-turn.mjs';
import { onPlannerTurns } from '../plan/webui-plan-live.mjs';
import { chatOf, viewAgents } from '../plan/webui-view-agents.mjs';
import { agyChats, agySkill } from './pet-agy.mjs';
import { isCommand, settingOf } from './pet-commands.mjs';
import { petActs } from './pet-acts.mjs';
import { petDrafts } from './pet-drafts.mjs';
import { extraLabels, extraParts, handover, saveUploads, titleOf, userLine } from './pet-input.mjs';
import {
  attachLabels,
  checkAttach,
  draftNews,
  otherChats,
  passportLines,
  PetError,
  petMessage,
  petParts,
  readFiles,
  systemFor,
} from './pet-prompt.mjs';
import { PLAIN } from './pet-plain.mjs';
import { modelName, normalSettings, PROVIDERS } from './pet-providers.mjs';
import { answeredInput, checkAnswers, questionsOf } from './pet-questions.mjs';
import { writeSeen } from './look-boards.mjs';
import { LOOK_COMMAND, lookUp } from './look-up.mjs';
import { callOf } from './pet-steps.mjs';
import {
  ATTACK_CALL,
  CHANGE_CALL,
  contractCalls,
  NOTES_CALL,
  GO_CALL,
  DO_CALL,
  PLAN_CALL,
  LOOK_CALL,
  OFFER_CALL,
  DRAW_CALL,
  draftId,
  emptyThread,
  FINDING_CALLS,
  PROPOSE_TOOL,
  reduce,
  REPORT_TOOL,
  SHOW_TOOL,
  since as changedSince,
  WRITING_CALLS,
} from './pet-thread.mjs';

export { PetError };
export const DEFAULTS = PROVIDERS.claude.defaults;
const IDLE_MS = 30 * 60e3;
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit', ...WRITING_CALLS]);
const WAIT_MS = 25e3;
const LIST_MAX = 30;
const TAIL_MAX = 64 * 1024;
const HOME_SERVER = path.join(import.meta.dirname, '../..', 'mcp', 'home-mcp.mjs');

const ACTED = new Set(['acting', 'feature']);
const OWN_TOOLS = [
  SHOW_TOOL,
  PROPOSE_TOOL,
  REPORT_TOOL,
  ATTACK_CALL,
  NOTES_CALL,
  OFFER_CALL,
  LOOK_CALL,
  GO_CALL,
  DO_CALL,
  PLAN_CALL,
  ...FINDING_CALLS,
];
const noteEdits = (t, used, at) => {
  t.touched ??= new Map();
  for (const { name, input } of used) {
    const file = EDIT_TOOLS.has(name) ? (input?.file_path ?? input?.path) : null;
    if (typeof file === 'string') {
      t.touched.set(file, at);
    }
  }
};
const WRITES = ['Edit', 'MultiEdit', 'Write', 'NotebookEdit'];

export const wiringOf = (root) => ({
  args: [HOME_SERVER, path.resolve(root), FINDINGS_COMMAND, LOOK_COMMAND],
  tools: OWN_TOOLS,
  deny: [`Edit(${THREAT_DOC})`],
  dirs: [],
  system: systemFor,
});

export function petArgs({ settings, session, allow = [], root = process.cwd(), wiring = wiringOf(root) }) {
  const server = wiring.args && { [SERVER]: { command: process.execPath, args: wiring.args } };
  return [
    '-p',
    ...(session ? ['--resume', session] : []),
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--model',
    settings.model,
    '--effort',
    settings.effort,
    '--permission-mode',
    settings.mode,
    ...(Number.isInteger(settings.window) ? ['--autocompact', String(settings.window)] : []),
    '--permission-prompt-tool',
    'stdio',
    ...(server ? ['--mcp-config', JSON.stringify({ mcpServers: server })] : []),
    '--settings',
    JSON.stringify(
      withGuards(root, {
        permissions: {
          allow: [...allow, ...wiring.tools],
          deny: wiring.deny,
        },
      }),
    ),
    ...wiring.dirs.flatMap((dir) => ['--add-dir', dir]),
    ...(wiring.system ? ['--append-system-prompt', wiring.system(callOf)] : []),
  ];
}

export function answerLine(id, choice, ask, answers = null) {
  const response =
    choice === 'no'
      ? { behavior: 'deny', message: 'The owner said no. Do not try it again; say what you would do instead.' }
      : {
          behavior: 'allow',
          updatedInput: answers ? answeredInput(ask.input, ask.questions, answers) : ask.input,
          ...(choice === 'always' && ask.suggestions.length > 0 ? { updatedPermissions: ask.suggestions } : {}),
        };
  return `${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: id, response } })}\n`;
}

function childEnv() {
  const env = { ...process.env, SWARM_HEADLESS: '1', AGY_CLI_DISABLE_AUTO_UPDATE: 'true' };
  delete env.CLAUDE_CODE_ENTRYPOINT;
  return env;
}

function onLines(stream, each) {
  let buf = '';
  stream?.on?.('data', (chunk) => {
    buf += String(chunk);
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) {
      try {
        each(JSON.parse(line));
      } catch {}
    }
  });
}

async function tailOf(file) {
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, TAIL_MAX);
    const { buffer } = await handle.read(Buffer.alloc(length), 0, length, size - length);
    return { text: buffer.toString('utf8'), cut: size > length };
  } finally {
    await handle.close();
  }
}

function standing(live, { failed }) {
  const meta = live?.state.meta;
  const busy = meta?.busy === true;
  const background = (meta?.tasks ?? []).some((task) => task.state === 'run');
  const at = live?.asks.size > 0 ? 'need' : busy || background ? 'work' : failed ? 'fail' : 'done';
  return { busy, at };
}

function openedBy({ state }) {
  const files = new Set();
  for (const item of state.items.filter((one) => one.kind === 'work')) {
    for (const step of item.steps) {
      for (const { kind, file } of [step, ...(step.helper?.steps ?? [])]) {
        if (kind === 'read' && file) {
          files.add(file);
        }
      }
    }
  }
  return files;
}

function takeChange(t, id) {
  const item = t.state.items.find((one) => one.kind === 'change' && one.id === id);
  if (!t.role || !item) {
    throw new PetError(404, 'This change is gone. Ask the agent for it again.');
  }
  if (item.state !== 'open') {
    throw new PetError(409, `This change is ${item.state}, so there is nothing to do with it.`);
  }
  const ask = t.state.items.slice(0, t.state.items.indexOf(item)).findLast((one) => one.kind === 'you')?.text;
  return { input: item.input, reads: openedBy(t), ask };
}

function endForNew(t, busy) {
  if (t.state.meta.busy) {
    throw new PetError(409, busy);
  }
  const child = t.child;
  t.child = null;
  child?.stdin?.end?.();
}

export function petSessions({
  root,
  spawn = nodeSpawn,
  bin = null,
  agyBin = null,
  home = undefined,
  passport = passportOf,
  now = Date.now,
  idleMs = IDLE_MS,
  onEdit = null,
  onPlan = () => {},
  onAsks = () => {},
  dir = path.join(root, '.claude', 'swarm', 'pet'),
  drafts = petDrafts({ root, dir, now }),
  agents = viewAgents({ root, spawn, ...(home ? { home } : {}), changed: onPlan }),
  git = null,
  boards = () => [],
}) {
  const threads = new Map();
  const acts = petActs(git);
  const rows = new Map();
  let skills = [];

  const sizeNow = (t) => sizeOf(root, t.settings);

  const save = (t) => {
    mkdirSync(dir, { recursive: true });
    const { id, title, settings, state, before, role, seen, plain } = t;
    writeFileSync(
      path.join(dir, `${id}.json`),
      JSON.stringify({
        id,
        title,
        settings,
        state,
        before,
        updated: now(),
        ...(role ? { role, seen } : {}),
        ...(plain ? { plain } : {}),
      }),
    );
  };

  function make(id, settings, title = '', { role = null, plain = false } = {}) {
    const t = {
      id,
      title,
      settings: normalSettings(settings?.window && !settings.sized ? { ...settings, sized: now() } : settings),
      state: emptyThread(),
      before: '',
      role,
      plain,
      seen: {},
      child: null,
      waiters: new Set(),
      asks: new Map(),
      turns: new Set(),
      answers: false,
      idle: null,
    };
    if (t.settings.provider !== 'claude') {
      t.state = reduce(t.state, {
        type: 'pet/provider',
        provider: t.settings.provider,
        window: PROVIDERS[t.settings.provider].window,
      });
    }
    threads.set(id, t);
    return t;
  }

  const load = (id) => {
    if (threads.has(id)) {
      return threads.get(id);
    }
    let saved = null;
    try {
      saved = JSON.parse(readFileSync(path.join(dir, `${id}.json`), 'utf8'));
    } catch {
      return null;
    }
    const t = make(id, saved.settings, saved.title, { role: saved.role ?? null, plain: saved.plain === true });
    t.seen = saved.seen ?? {};
    const meta = { ...emptyThread().meta, ...saved.state.meta, busy: false, outside: 0, draft: '', phase: null };
    meta.tool = null;
    t.state = reduce({ ...saved.state, meta }, { type: 'pet/exit', text: '' });
    t.before = saved.before ?? '';
    for (const item of t.state.items.filter((one) => one.kind === 'drawing' && one.state === 'drawing')) {
      const patch = { state: 'failed', error: 'The app closed while it was drawn.' };
      t.state = reduce(t.state, { type: 'pet/draft', id: item.id, patch });
    }
    return t;
  };

  const keepDocs = () => {
    try {
      syncDocs(root);
    } catch (error) {
      console.error(`private files not synced: ${error.message}`);
    }
  };

  const pullFiles = async () => {
    try {
      await pullDocs(root);
    } catch (error) {
      console.error(`private files not synced: ${error.message}`);
    }
  };

  const apply = (t, event) => {
    const next = reduce(t.state, event, { root, now: now() });
    if (next === t.state) {
      return;
    }
    const ended = t.state.meta.busy && !next.meta.busy;
    t.state = next;
    if (ended) {
      keepDocs();
    }
    for (const wake of t.waiters) {
      wake();
    }
    t.waiters.clear();
  };

  const rest = (t) => {
    clearTimeout(t.idle);
    t.idle = setTimeout(() => {
      const { busy, tasks } = t.state.meta;
      if (busy || t.asks.size > 0 || tasks.some((task) => task.state === 'run' || task.state === 'stopping')) {
        rest(t);
      } else {
        t.child?.stdin?.end?.();
      }
    }, idleMs);
    t.idle.unref?.();
  };

  const track = (t, event, spent) => {
    const { meta } = t.state;
    const { total, usage } = usageSince(t.counted, event.usage);
    t.counted = total;
    const usd = Math.max(0, (Number(meta.cost) || 0) - (Number(spent) || 0));
    if (usd === 0 && Object.values(usage).every((count) => count === 0)) {
      return;
    }
    recordTurn(root, {
      provider: meta.provider,
      ...(t.role ? { role: 'contract', key: t.role.plan } : { role: t.plain ? 'chat' : 'delamain', key: 'webui' }),
      model: meta.model,
      effort: meta.effort,
      usd,
      usage,
      durationMs: Number(event.duration_ms) || null,
      at: new Date(now()),
    });
    if (t.role) {
      agents.spent(t.role, usd);
    }
  };

  const onEvent = (t, event) => {
    if (event.type === 'control_request' && event.request?.subtype === 'can_use_tool') {
      t.asks.set(event.request_id, {
        input: event.request.input ?? {},
        questions: questionsOf(event.request.tool_name, event.request.input),
        suggestions: event.request.permission_suggestions ?? [],
        at: now(),
      });
    }
    if (event.type === 'system' && event.subtype === 'init' && Array.isArray(event.skills) && event.skills.length > 0) {
      ({ skills } = event);
    }
    if (event.type === 'conversation_reset') {
      t.again = true;
      t.before = '';
      t.seen = {};
    }
    const spent = t.state.meta.cost;
    apply(t, event);
    if (event.type === 'control_request') {
      onAsks();
    }
    if (event.type === 'result') {
      track(t, event, spent);
    }
    const used = event.type === 'assistant' ? (event.message?.content ?? []) : [];
    for (const block of event.parent_tool_use_id ? [] : used) {
      if (block?.type === 'tool_use' && block.name === PROPOSE_TOOL) {
        void makeDraft(t, block);
      }
      if (block?.type === 'tool_use' && block.name === DO_CALL) {
        void prepareAct(t, draftId(block.id));
      }
      if (block?.type === 'tool_use' && block.name === GO_CALL) {
        void showPlace(t.id, block);
      }
      if (block?.type === 'tool_use' && t.role && Object.hasOwn(CONTRACT, block.name)) {
        CONTRACT[block.name](t, draftId(block.id), block.input ?? {});
      }
      if (block?.type === 'tool_use' && Object.hasOwn(TAKES, block.name)) {
        takeReport(t, block);
      }
    }
    if (used.some((c) => c?.type === 'tool_use' && EDIT_TOOLS.has(c.name))) {
      t.edited = true;
      noteEdits(t, used, now());
    }
    if (t.edited && (event.type === 'user' || event.type === 'result')) {
      t.edited = false;
      try {
        onEdit?.();
      } catch {}
    }
    if (event.type === 'result') {
      t.answers = false;
      if (t.turns.size > 0) {
        apply(t, { type: 'pet/busy' });
      }
      save(t);
      rest(t);
    }
  };

  function patchDraft(thread, id, patch, note = null) {
    const t = typeof thread === 'string' && ID.test(thread) ? load(thread) : null;
    if (t) {
      apply(t, { type: 'pet/draft', id, patch, ...(note ? { note: note.text, tone: note.tone } : {}) });
      save(t);
    }
  }

  async function prepareAct(t, id) {
    const item = t.state.items.find((one) => one.kind === 'acting' && one.id === id);
    if (item) {
      patchDraft(t.id, id, await acts.prepare(item.act));
    }
  }

  async function showPlace(id, block) {
    const found = await lookUp(root, block.input, codebaseOf).catch(() => null);
    patchDraft(id, draftId(block.id), found?.ok ? { state: 'open', place: found.place } : { state: 'failed' });
  }

  async function makeDraft(t, block) {
    const id = draftId(block.id);
    const made = await drafts
      .build({ thread: t.id, id, input: block.input ?? {} })
      .catch((error) => ({ patch: { state: 'failed', error: error.message }, replaced: [] }));
    for (const old of made.replaced) {
      patchDraft(old.thread, old.id, { state: 'replaced' });
    }
    patchDraft(t.id, id, made.patch);
  }

  const changeActs = {
    accept: ({ chat, id }) => {
      const t = need(chat);
      const patch = agents.accept(t.role, takeChange(t, id));
      patchDraft(t.id, id, patch);
      return { ok: true };
    },
    discard: ({ chat, id }) => {
      const t = need(chat);
      takeChange(t, id);
      patchDraft(t.id, id, { state: 'discarded' });
      return { ok: true };
    },
    undo: ({ chat, id }) => {
      const t = need(chat);
      const item = t.state.items.find((one) => one.kind === 'change' && one.id === id);
      if (!t.role || item?.state !== 'accepted') {
        throw new PetError(409, 'Only a change that is in the contract can be undone.');
      }
      patchDraft(t.id, id, agents.undo(t.role, item.planRev));
      return { ok: true };
    },
  };

  const CONTRACT = {
    [CHANGE_CALL]: (t, id, input) => {
      let patch;
      try {
        patch = { ...agents.offer(t.role, input, openedBy(t)), input };
      } catch (error) {
        patch = { state: 'failed', error: error.message };
      }
      patchDraft(t.id, id, patch);
      if (patch.state === 'open' && t.settings.mode === 'auto') {
        try {
          changeActs.accept({ chat: t.id, id });
        } catch (error) {
          patchDraft(t.id, id, { state: 'failed', error: error.message });
        }
      }
    },
    [DRAW_CALL]: (t, id, input) => {
      void agents
        .draw(t.role, input)
        .catch((error) => ({ state: 'failed', error: error.message }))
        .then((patch) => patchDraft(t.id, id, patch));
    },
  };

  const wired = (t) => {
    if (t.plain) {
      return PLAIN;
    }
    return t.role
      ? {
          args: agents.serverOf(t.role),
          tools: contractCalls(t.role.lens),
          deny: WRITES,
          dirs: agents.dirsOf(t.role),
          system: (call) => agents.systemOf(t.role, call),
        }
      : wiringOf(root);
  };

  const allowOf = (t) => (t.plain ? [] : (readBoardConfig(root)?.swarm?.allow ?? []));

  const TAKES = {
    [REPORT_TOOL]: (_t, input) => {
      const read = takeAudit(root, input, { now: now() });
      return read.ok ? { ...read, card: { found: read.findings.length, dropped: read.dropped.length } } : read;
    },
    [NOTES_CALL]: (_t, input) => {
      const read = takeNotes(root, input, { now: now() });
      return read.ok ? { ...read, card: { found: read.notes.length, dropped: read.dropped.length } } : read;
    },
    [ATTACK_CALL]: (t, input) => {
      return takeAttack(root, input, { provider: t.settings.provider, now });
    },
  };

  function takeReport(t, block) {
    const id = draftId(block.id);
    let read;
    try {
      read = TAKES[block.name](t, block.input ?? {});
    } catch (error) {
      read = { ok: false, error: error.message };
    }
    patchDraft(
      t.id,
      id,
      read.ok ? { state: 'taken', title: read.title, ...read.card } : { state: 'failed', error: read.error },
    );
    if (read.ok) {
      try {
        onEdit?.();
      } catch {}
    }
  }

  async function settleDraft(run, { edits = false } = {}) {
    const done = await run();
    patchDraft(done.thread, done.id, done.patch);
    if (!done.ok) {
      throw new PetError(409, done.error);
    }
    if (edits) {
      try {
        onEdit?.();
      } catch {}
    }
    const { threatModel } = done;
    return {
      ok: true,
      patch: { state: done.patch.state, commit: done.patch.commit, ...(threatModel ? { threatModel } : {}) },
    };
  }

  const draftActs = {
    accept: ({ id, drop }) =>
      settleDraft(async () => ({ id, ...(await drafts.accept(id, { drop })) }), { edits: true }),
    discard: ({ id }) => settleDraft(async () => ({ id, ...drafts.discard(id) })),
    commit: ({ id, message }) =>
      settleDraft(async () => ({ id, ...(await drafts.commit(id, message)) }), { edits: true }),
    open: () => drafts.open(),
    full: ({ id }) => drafts.full(id),
    sheet: ({ id, file }) => drafts.sheet(id, file),
  };

  function watch(t, child, each, { resumed = false } = {}) {
    let err = '';
    t.child = child;
    t.counted = null;
    apply(t, { type: 'pet/start', effort: t.settings.effort, resumed });
    onLines(child.stdout, each);
    child.stderr?.on?.('data', (chunk) => {
      err = `${err}${chunk}`.slice(-2000);
    });
    child.stdin?.on?.('error', () => {});
    const gone = (text) => {
      if (t.child !== child) {
        return;
      }
      t.child = null;
      t.answers = false;
      t.asks.clear();
      apply(t, { type: 'pet/exit', text });
      save(t);
      onAsks();
    };
    child.once?.('close', () => gone(err.trim().split('\n').at(-1)?.slice(0, 300) ?? ''));
    child.once?.('error', (error) => gone(`The agent could not start: ${error.message}`));
    return child;
  }

  const pipes = (env = {}) => ({
    cwd: root,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    env: { ...childEnv(), ...env },
  });

  function startClaude(t) {
    const cfg = readBoardConfig(root);
    const { session } = t.state.meta;
    t.size = sizeNow(t);
    const settings = { ...t.settings, window: t.size, ...(t.role ? { mode: 'default' } : {}) };
    const argv = petArgs({ settings, session, allow: allowOf(t), root, wiring: wired(t) });
    const child = spawn(bin ?? findClaude(cfg), argv, pipes());
    return watch(t, child, (event) => onEvent(t, event), { resumed: Boolean(session) });
  }

  const agy = agyChats({
    root,
    sizeNow,
    wired,
    dir,
    emit: onEvent,
    allow: allowOf,
    launch: (t, argv, env, each) => {
      refuseAntigravity(root);
      return watch(t, spawn(agyBin ?? findAgy(readBoardConfig(root)), argv, pipes(env)), each);
    },
  });

  const DRIVE = {
    claude: {
      write: (t, message, extra) => (t.child ?? startClaude(t)).stdin.write(userLine(message, extra)),
      stop: (t) => {
        t.child.stdin.write(interruptLine());
        for (const [ask, pending] of t.asks) {
          t.child.stdin.write(answerLine(ask, 'no', pending));
        }
      },
      model: (t, model) => t.child?.stdin.write(modelLine(model)),
      mode: (t, mode) => (t.role ? null : t.child?.stdin.write(modeLine(mode))),
      effort: (t) => endForNew(t, 'Change the effort when the agent is done.'),
      answer: (t, ask, choice, pending, answers) => t.child.stdin.write(answerLine(ask, choice, pending, answers)),
      stopTask: (t, task) => t.child.stdin.write(controlLine({ subtype: 'stop_task', task_id: task.id })),
    },
    antigravity: agy,
  };

  const need = (id) => {
    const t = typeof id === 'string' && ID.test(id) ? load(id) : null;
    if (!t) {
      throw new PetError(404, 'There is no such chat.');
    }
    return t;
  };

  function viewChat(role) {
    const id = chatOf(role);
    return load(id) ?? make(id, agents.settingsOf(role), agents.nameOf(role), { role });
  }

  function plannerSays(role, event, turn) {
    let t;
    try {
      t = agents.owns(role.plan) ? viewChat(role) : null;
    } catch {
      return;
    }
    if (!t) {
      return;
    }
    if (event.type === 'pet/begun') {
      const { context, cache, model } = t.state.meta;
      t.kept = t.turns.size > 0 ? t.kept : { context, cache, model };
      t.turns.add(turn);
      apply(t, event);
      save(t);
    } else if (event.type === 'pet/rest') {
      t.turns.delete(turn);
      t.title = agents.nameOf(role);
      apply(t, { ...event, kept: t.turns.size > 0 ? {} : t.kept, answers: t.answers });
      save(t);
    } else if (!turn.signal.aborted) {
      apply(t, event);
    }
  }

  const deaf = onPlannerTurns(home, plannerSays);

  const othersOf = (t) =>
    [...(t.role || t.plain ? [] : threads.values())]
      .filter((other) => other !== t && other.state.items.length > 0)
      .map((other) => ({
        title: other.title,
        at: standing(other, { failed: Boolean(other.state.meta.error) }).at,
        said: other.state.items.findLast((item) => item.kind === 'say')?.text ?? '',
      }));

  async function parts(t, { text, attach: given, uploads = [], pastes = [], mentions = [] }) {
    const attach = t.plain ? checkAttach(null) : given;
    const files = await readFiles(root, attach.files);
    const first = t.again === true || !t.state.items.some((item) => item.kind === 'you');
    const told = t.role ? agents.contextOf(t.role, first ? {} : t.seen) : null;
    const pass = first && !t.plain ? await Promise.resolve(passport(root)).then(passportLines, () => []) : [];
    return {
      files,
      shown: attach,
      seen: told?.seen,
      args: {
        plain: t.plain === true,
        text,
        attach,
        files,
        passport: pass,
        before: first ? t.before : '',
        extra: [
          ...(told ? [...told.parts, ...agents.newsOf(t.state.items)] : []),
          ...draftNews(t.state.items),
          ...otherChats(othersOf(t)),
          ...extraParts({ uploads, pastes, mentions, byPath: PROVIDERS[t.settings.provider].byPath }),
        ],
      },
    };
  }

  function settle(t, { skill, text, change = null, say }) {
    apply(t, { type: 'pet/told', text, attach: [{ kind: 'skill', label: `/${skill}` }] });
    let told = say;
    try {
      set({ id: t.id, ...change });
    } catch (error) {
      told = error.message;
    }
    if (told) {
      apply(t, { type: 'pet/note', text: told });
    }
    save(t);
    return { id: t.id };
  }

  function resize(t) {
    const { busy, tasks } = t.state.meta;
    const works = busy || tasks.some(({ state }) => state === 'run');
    if (t.child && !works && t.settings.provider === 'claude' && t.size !== sizeNow(t)) {
      endForNew(t);
    }
  }

  function noteBoards() {
    try {
      writeSeen(root, boards());
    } catch (error) {
      console.error(`The boards could not be kept for the chat: ${error.message}`);
    }
  }

  async function send(input) {
    const { id, text, settings, skill = null, uploads = [], pastes = [], mentions = [] } = input;
    const role = agents.roleOf(input.role);
    const t = role
      ? viewChat(role)
      : id
        ? need(id)
        : make(randomUUID(), settings, titleOf(input), { plain: input.plain });
    noteBoards();
    const wanted = settingOf(skill, text, {
      settings: { ...t.settings, window: sizeNow(t) },
      provider: PROVIDERS[t.settings.provider],
    });
    if (wanted) {
      return settle(t, { skill, text, ...wanted });
    }
    const steer = t.state.meta.busy;
    resize(t);
    const stops = t.stops ?? 0;
    const first = t.again === true || !t.state.items.some((item) => item.kind === 'you');
    clearTimeout(t.idle);
    await pullFiles();
    keepDocs();
    const stored = await saveUploads(dir, t.id, uploads, now());
    const { files, args, shown, seen = {} } = await parts(t, { ...input, uploads: stored });
    const more = extraLabels({ thread: t.id, uploads: stored, pastes, mentions, skill });
    apply(t, { type: 'pet/you', text, attach: attachLabels(shown, files, more), steer });
    save(t);
    t.again = first && (t.stops ?? 0) !== stops;
    if ((t.stops ?? 0) !== stops) {
      return { id: t.id };
    }
    const message = petMessage({ ...args, ...skillOf(t, skill) });
    t.seen = isCommand(skill) ? t.seen : seen;
    t.answers = true;
    try {
      DRIVE[t.settings.provider].write(t, message, { uploads: stored });
    } catch (error) {
      apply(t, { type: 'pet/exit', text: error.message });
    }
    return { id: t.id };
  }

  const skillOf = (t, skill) =>
    skill && skill !== 'compact' && t.settings.provider === 'antigravity'
      ? { skill, call: agySkill({ root, home, name: skill }) }
      : { skill };

  async function preview(input) {
    const role = agents.roleOf(input.role);
    const t = role
      ? viewChat(role)
      : input.id
        ? need(input.id)
        : { settings: normalSettings(input.settings), state: emptyThread(), before: '', plain: input.plain };
    const { args } = await parts(t, input);
    const sizes = petParts(args).map((part) => ({ label: part.label, own: part.own, chars: part.text.length }));
    const text = petMessage({ ...args, ...skillOf(t, input.skill) });
    return { text, chars: text.length, parts: sizes };
  }

  function answer({ id, ask, choice, answers: given = null }) {
    const t = need(id);
    const pending = t.asks.get(ask);
    if (!pending || !t.child) {
      throw new PetError(409, 'This question is no longer open.');
    }
    const answers = pending.questions && choice !== 'no' ? checkAnswers(pending.questions, given) : null;
    if (pending.questions && choice !== 'no' && !answers) {
      throw new PetError(400, 'Answer every question first.');
    }
    t.asks.delete(ask);
    DRIVE[t.settings.provider].answer(t, ask, choice, pending, answers);
    apply(t, { type: 'pet/answered', id: ask, choice, answers });
    onAsks();
    return { ok: true };
  }

  function offer({ id, item, state }) {
    const t = need(id);
    if (!t.state.items.some((one) => one.kind === 'offered' && one.id === item)) {
      throw new PetError(404, 'This offer is gone.');
    }
    apply(t, { type: 'pet/offer', id: item, state });
    save(t);
    return { ok: true };
  }

  function actIn(id, item, states) {
    const t = need(id);
    const found = t.state.items.find((one) => ACTED.has(one.kind) && one.id === item);
    if (!found || !states.includes(found.state)) {
      throw new PetError(409, 'This is settled already.');
    }
    return { t, found };
  }

  async function act({ id, item }) {
    const { t, found } = actIn(id, item, ['open']);
    if (found.kind !== 'acting' || acts.byPage(found.act)) {
      throw new PetError(400, 'The page does this one.');
    }
    patchDraft(t.id, item, { state: 'running' });
    const done = await acts.perform(found).catch((error) => ({ state: 'failed', say: error.message }));
    patchDraft(t.id, item, done);
    return { ok: true, state: done.state };
  }

  async function undoAct({ id, item }) {
    const { t, found } = actIn(id, item, ['done']);
    if (!found.undo) {
      throw new PetError(409, 'There is no undo for this.');
    }
    patchDraft(t.id, item, { state: 'running' });
    patchDraft(t.id, item, await acts.undo(found.undo).catch((error) => ({ state: 'done', say: error.message })));
    return { ok: true };
  }

  function toldAct({ id, item, state, say }) {
    const { t, found } = actIn(id, item, ['open']);
    if (state === 'done' && found.kind === 'acting' && !acts.byPage(found.act)) {
      throw new PetError(400, 'Delamain does this one.');
    }
    patchDraft(t.id, item, { state, say });
    return { ok: true };
  }

  function went({ id, item }) {
    const t = need(id);
    const going = t.state.items.find((one) => one.kind === 'going' && one.id === item);
    if (!going?.place) {
      throw new PetError(404, 'This place is gone.');
    }
    const first = going.state === 'open';
    patchDraft(t.id, item, { state: 'opened' });
    return { ok: true, first };
  }

  function stop({ id }) {
    const t = need(id);
    if (t.state.meta.busy) {
      t.stops = (t.stops ?? 0) + 1;
      for (const turn of t.turns) {
        turn.abort();
      }
      if (t.child && t.answers) {
        DRIVE[t.settings.provider].stop(t);
      }
      for (const ask of t.asks.keys()) {
        apply(t, { type: 'pet/answered', id: ask, choice: 'no' });
      }
      t.asks.clear();
      t.answers = false;
      apply(t, { type: 'pet/stopped' });
      onAsks();
    }
    return { ok: true };
  }

  function set({ id, ...given }) {
    const t = need(id);
    const { provider } = t.settings;
    const drive = DRIVE[provider];
    const next = normalSettings({ ...given, provider }, t.settings);
    if (next.model !== t.settings.model) {
      t.settings.model = next.model;
      drive.model(t, next.model);
      apply(t, { type: 'pet/model', model: next.model });
      apply(t, {
        type: 'pet/note',
        text: `Now on ${modelName(provider, next.model)}. The next answer reads the chat again, so it costs a bit more.`,
      });
    }
    if (next.mode !== t.settings.mode) {
      t.settings.mode = next.mode;
      drive.mode(t, next.mode);
      apply(t, { type: 'pet/mode', mode: next.mode });
    }
    if (next.effort !== t.settings.effort) {
      drive.effort(t);
      t.settings.effort = next.effort;
      apply(t, { type: 'pet/effort', effort: next.effort });
    }
    if (given.window !== undefined) {
      Object.assign(t.settings, { window: given.window, sized: now() });
    }
    save(t);
    return { ok: true };
  }

  function setSize(window) {
    try {
      return { ok: true, size: setSizeOfAll(root, window, now()) };
    } catch (error) {
      throw new PetError(400, error.message);
    }
  }

  function moveTo({ id, settings }) {
    const from = need(id);
    if (from.state.meta.busy) {
      throw new PetError(409, 'Wait until the agent is done, or stop it, then change the provider.');
    }
    const t = make(randomUUID(), settings, from.title, { plain: from.plain });
    const name = PROVIDERS[from.settings.provider].name;
    t.before = handover(from.state.items, name);
    apply(t, {
      type: 'pet/note',
      tone: 'plain',
      text: `A new chat with ${PROVIDERS[t.settings.provider].name}. It gets a summary of the chat with ${name} with your first message.`,
    });
    save(t);
    return { id: t.id };
  }

  function stopTask({ id, task }) {
    const t = need(id);
    const found = t.state.meta.tasks.find((entry) => entry.id === task);
    if (!found || found.state !== 'run' || !t.child) {
      throw new PetError(409, 'This task is no longer running.');
    }
    apply(t, { type: 'pet/task', id: task });
    DRIVE[t.settings.provider].stopTask(t, found);
    return { ok: true };
  }

  async function taskOutput({ id, task }) {
    const t = need(id);
    const found = t.state.meta.tasks.find((entry) => entry.id === task);
    const steps = t.state.items.flatMap((item) => (item.kind === 'work' ? item.steps : []));
    const step = steps.find((entry) => entry.task === task);
    const file = found?.out ?? step?.outFile ?? null;
    if (!found || !file) {
      throw new PetError(404, 'This task kept no output.');
    }
    const tail = await tailOf(file).catch(() => ({ text: '', cut: false }));
    return { task, state: found.state, title: found.title, cmd: step?.cmd ?? null, ...tail };
  }

  function view({ id, role: given = null, since = -1, wait = WAIT_MS }) {
    const role = agents.roleOf(given);
    const t = role ? viewChat(role) : need(id);
    const from = since > t.state.seq ? -1 : since;
    const answerNow = () => ({
      id: t.id,
      title: t.title,
      plain: t.plain,
      settings: { ...t.settings, window: sizeNow(t) },
      ...changedSince(t.state, from),
    });
    if (t.state.seq !== from || wait <= 0) {
      return Promise.resolve(answerNow());
    }
    return new Promise((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        resolve(answerNow());
      };
      const timer = setTimeout(() => {
        t.waiters.delete(wake);
        resolve({ id: t.id, seq: t.state.seq, same: true });
      }, wait);
      timer.unref?.();
      t.waiters.add(wake);
    });
  }

  function savedRow(name) {
    try {
      const file = path.join(dir, name);
      const { mtimeMs, size } = statSync(file);
      const stamp = `${mtimeMs}:${size}`;
      if (rows.get(name)?.stamp !== stamp) {
        const {
          id,
          title,
          updated,
          settings,
          state,
          role = null,
          plain = false,
        } = JSON.parse(readFileSync(file, 'utf8'));
        const row = {
          id,
          title,
          updated,
          role,
          plain,
          provider: settings?.provider ?? 'claude',
          model: settings?.model ?? null,
          failed: Boolean(state?.meta?.error),
          waits: (state?.items ?? []).some((item) => item.kind === 'change' && item.state === 'open'),
          born: state?.items?.find((item) => item.kind === 'you')?.at ?? updated,
        };
        rows.set(name, { stamp, row });
      }
      return rows.get(name).row;
    } catch {
      return null;
    }
  }

  function list() {
    let names = [];
    try {
      names = readdirSync(dir).filter((n) => n.endsWith('.json'));
    } catch {
      return [];
    }
    return names
      .map(savedRow)
      .filter(Boolean)
      .map(({ waits, ...row }) => {
        const live = threads.get(row.id);
        const stands = standing(live, row);
        const at = waits && stands.at === 'done' ? 'need' : stands.at;
        return Object.assign(row, stands, { at, began: live?.state.meta.began ?? null });
      })
      .toSorted((a, b) => b.updated - a.updated)
      .slice(0, LIST_MAX);
  }

  const waiting = () =>
    [...threads.values()].flatMap((t) =>
      t.state.items
        .filter((item) => item.kind === 'ask' && item.state === 'open' && t.asks.has(item.id))
        .map(({ id, title, detail, always, questions = null }) => ({
          chat: t.id,
          name: t.title,
          role: t.role,
          ask: id,
          title,
          detail,
          always,
          questions,
          at: t.asks.get(id).at ?? now(),
        })),
    );

  const editing = () =>
    [...threads.values()]
      .filter((t) => t.state.meta.busy)
      .flatMap((t) =>
        [...(t.touched ?? [])].map(([file, at]) => ({
          file,
          at,
          chat: t.id,
          name: t.title,
          model: t.settings.model ?? null,
        })),
      );

  function close() {
    deaf();
    for (const t of threads.values()) {
      clearTimeout(t.idle);
      for (const wake of t.waiters) {
        wake();
      }
      t.child?.stdin?.end?.();
      t.child?.kill?.();
    }
  }

  return {
    send,
    preview,
    answer,
    offer,
    went,
    act,
    undoAct,
    toldAct,
    stop,
    set,
    setSize,
    moveTo,
    stopTask,
    taskOutput,
    view,
    list,
    waiting,
    editing,
    close,
    drafts: draftActs,
    changes: changeActs,
    dir,
    skills: () => skills,
  };
}
