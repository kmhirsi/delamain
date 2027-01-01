import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { FINDINGS_COMMAND } from '../../health/index.mjs';
import { FINDINGS } from '../../mcp/finding-tools.mjs';
import { ATTACK_TOOL } from '../../mcp/attack-tool.mjs';
import { REPORT } from '../../mcp/audit-tool.mjs';
import { toolsOf } from '../../mcp/contract-tools.mjs';
import { NOTES } from '../../mcp/notes-tool.mjs';
import { ACT_TOOLS } from '../../mcp/app-acts.mjs';
import { APP_TOOLS } from '../../mcp/app-tools.mjs';
import { OFFER_APP } from '../../mcp/run-app-tool.mjs';
import { PROPOSE, SERVER, TOOL } from '../../mcp/home-mcp.mjs';
import { antigravityProvider, capEffort, orchDeny } from '../../providers/antigravity.mjs';
import { agyClient } from './agy-client.mjs';
import {
  EDIT_TOOLS,
  EVENTS_FILE,
  GUARD_ENV,
  isFree,
  isInside,
  judge,
  pathOf,
  POLICY_FILE,
  realOf,
  SHELL_TOOLS,
} from './agy-guard.mjs';
import { agySteps, homeTool, toolOf } from './agy-steps.mjs';
import { handover } from './pet-input.mjs';
import { LOOK_COMMAND } from './look-up.mjs';
import { systemFor } from './pet-prompt.mjs';

const POLL_MS = 250;
const GUARD_SCRIPT = path.join(import.meta.dirname, 'agy-guard.mjs');
const HOME_SERVER = path.join(import.meta.dirname, '../..', 'mcp', 'home-mcp.mjs');
const SHELL = process.platform === 'win32' ? 'PowerShell' : 'Bash';
const AGY_MODE = { default: 'default', acceptEdits: 'accept-edits', plan: 'default', auto: 'accept-edits' };
const READ_ONLY = new Set([
  TOOL,
  PROPOSE,
  REPORT,
  ATTACK_TOOL,
  NOTES,
  OFFER_APP,
  ...APP_TOOLS,
  ...ACT_TOOLS,
  FINDINGS,
  ...toolsOf('ui'),
]);
const ROOT_WORK = new Set(['agent_message_chunk', 'agent_thought_chunk', 'tool_call']);
const SAID = new Set(['agent_message_chunk', 'agent_thought_chunk']);
const COMPACT = '/compact';
const REFUSED = 'The owner said no to that. Do not try it again; say in one or two lines what you would do instead.';

const callIn = (tool) => `the tool "${tool}" of the MCP server "${SERVER}"`;

const commandOf = (call) => String(call.args?.CommandLine ?? call.args?.Command ?? '');

export function isAllowed(command, rules = []) {
  if (!command || /[;&|<>`$(){}@\r\n]/u.test(command)) {
    return false;
  }
  return rules.some((rule) => {
    const wanted = /^Bash\((?<cmd>.*)\)$/su.exec(rule)?.groups.cmd;
    if (!wanted) {
      return false;
    }
    const start = wanted.replace(/(?::| )\*$/u, '');
    return command === start || (start !== wanted && !start.includes('*') && command.startsWith(`${start} `));
  });
}

const isHere = (call, root) => !call.args?.Cwd || path.relative(root, path.resolve(root, call.args.Cwd)) === '';

export function grantOf(call, root) {
  if (EDIT_TOOLS.has(call.name)) {
    const file = pathOf(call.args);
    if (!file) {
      return null;
    }
    return isFree(root, file) ? 'edit' : `edit:${realOf(path.resolve(root, file))}`;
  }
  if (SHELL_TOOLS.has(call.name)) {
    return commandOf(call) && isHere(call, root) ? `run:${commandOf(call)}` : null;
  }
  return `tool:${toolOf(call, SHELL)[0]}`;
}

export function agySkill({ root, home = homedir(), name }) {
  const file = [
    path.join(root, '.agents', 'skills'),
    path.join(root, '.claude', 'skills'),
    path.join(home, '.claude', 'skills'),
  ]
    .map((folder) => path.join(folder, name, 'SKILL.md'))
    .find((at) => existsSync(at));
  return file ? `Use the skill "${name}": read ${file} and follow it.` : `/${name}`;
}

const image = (mimeType, data) => ({ type: 'image', mimeType, data });

export function agyBlocks(message, { uploads = [] } = {}) {
  return [
    { type: 'text', text: message },
    ...uploads
      .filter((upload) => upload.kind === 'image')
      .map((upload) => image(upload.type, upload.bytes.toString('base64'))),
  ];
}

export function writeGuard(dir) {
  const folder = path.join(dir, 'agy-guard');
  const hook = { type: 'command', command: `"${process.execPath}" "${GUARD_SCRIPT}"`, timeout: 20 };
  const tools = [{ matcher: '*', hooks: [hook] }];
  mkdirSync(path.join(folder, '.agents'), { recursive: true });
  writeFileSync(
    path.join(folder, '.agents', 'hooks.json'),
    JSON.stringify({ delamain: { PreToolUse: tools, PostToolUse: tools, Stop: [hook] } }),
  );
  return folder;
}

function lineReader(file) {
  let at = 0;
  return () => {
    let text = '';
    try {
      text = readFileSync(file, 'utf8').slice(at);
    } catch {
      return [];
    }
    const whole = text.slice(0, text.lastIndexOf('\n') + 1);
    at += whole.length;
    return whole
      .split('\n')
      .filter(Boolean)
      .flatMap((line) => {
        try {
          return [JSON.parse(line)];
        } catch {
          return [];
        }
      });
  };
}

function priceOf(usage, model) {
  const counted = {
    input: usage?.inputTokens ?? 0,
    output: usage?.outputTokens ?? 0,
    cacheRead: usage?.cachedReadTokens ?? 0,
  };
  return antigravityProvider.costOf({ result: { usage }, usage: counted, turn: counted }, model, {}).usd;
}

const quietly = (work) => void work.catch(() => {});

function rested(live) {
  clearInterval(live.poll);
  live.poll = null;
}

const liveOf = (t) => (t.agy && t.agy.child === t.child ? t.agy : null);

async function tune(t, live) {
  const { model, effort, mode } = t.settings;
  const set = (configId, value) =>
    live.client.call('session/set_config_option', { sessionId: live.session, configId, value });
  await set('model', model);
  await set('thought_level', capEffort(effort, model));
  await set('mode', AGY_MODE[mode]);
}

const HOME_WIRING = (root) => ({ args: [HOME_SERVER, root, FINDINGS_COMMAND, LOOK_COMMAND], system: systemFor });

const usedBy = (t) => t.state.meta.context.used;
const modeOf = (t) => (t.role ? 'plan' : t.settings.mode);

export function agyChats({
  root: given,
  dir,
  launch,
  emit,
  allow = () => [],
  pollMs = POLL_MS,
  wired = null,
  sizeNow = () => null,
}) {
  const root = path.resolve(given);
  const wiring = (t) => wired?.(t) ?? HOME_WIRING(root);
  const folderOf = (t) => path.join(dir, 'agy', t.id);

  const policyOf = (t) => ({ mode: modeOf(t), root, own: path.resolve(dir), deny: orchDeny() });
  const writePolicy = (t) => writeFileSync(path.join(folderOf(t), POLICY_FILE), JSON.stringify(policyOf(t)));

  async function connect(t, live) {
    const { client } = live;
    const known = t.state.meta.session;
    const { args, system } = wiring(t);
    const setup = {
      cwd: root,
      mcpServers: args ? [{ name: SERVER, command: process.execPath, args, env: [] }] : [],
      ...(system ? { _meta: { antigravity: { systemPrompt: { append: system(callIn) } } } } : {}),
    };
    await client.hello();
    if (known) {
      live.session = await client.call('session/resume', { ...setup, sessionId: known }).then(
        () => known,
        () => null,
      );
    }
    if (!live.session) {
      const made = await client.call('session/new', setup);
      live.session = made.sessionId;
      live.before = known ? handover(t.state.items, 'Antigravity') : '';
      if (known) {
        emit(t, { type: 'pet/note', text: 'Antigravity no longer has this chat, so it goes on from a summary of it.' });
      }
    }
    emit(t, { type: 'system', subtype: 'init', session_id: live.session, model: t.settings.model, skills: [] });
    await tune(t, live);
  }

  function rest(t, live) {
    if (live.pending > 0 && !live.idle && live.steps.working()) {
      live.idle = true;
      live.steps.pause();
      emit(t, { type: 'result', is_error: false });
    }
  }

  function drain(t, live) {
    try {
      for (const line of live.lines()) {
        live.steps.guard(line);
        if (line.event === 'Stop' && line.chat === line.root) {
          rest(t, live);
        }
      }
    } catch {}
  }

  const busy = (t, live) => {
    live.idle = false;
    emit(t, { type: 'system', subtype: 'status', status: 'requesting' });
  };

  function onUpdate(t, live, update) {
    if (live.unsafe || (live.muted && SAID.has(update.sessionUpdate))) {
      return;
    }
    if (live.idle && ROOT_WORK.has(update.sessionUpdate) && !update.toolCallId?.includes(':')) {
      busy(t, live);
    }
    if (update.sessionUpdate === 'agent_message_chunk') {
      live.refused = false;
    }
    live.steps.update(update);
  }

  function verdict(t, live, call) {
    const own = homeTool(call);
    if (judge({ toolCall: call }, policyOf(t)).decision === 'deny') {
      return 'reject';
    }
    if (modeOf(t) === 'plan') {
      return READ_ONLY.has(own) ? 'allow' : 'reject';
    }
    const free =
      t.settings.mode === 'auto' ||
      own !== null ||
      live.grants.has(grantOf(call, root)) ||
      (SHELL_TOOLS.has(call.name) && isHere(call, root) && isAllowed(commandOf(call), live.allow));
    return free ? 'allow' : null;
  }

  function onAsk(t, live, rpc, { toolCall: call = {}, options = [] }) {
    const option = (kind) => options.find((one) => String(one.kind).startsWith(kind))?.optionId ?? null;
    if (live.muted || live.unsafe) {
      live.client.pick(rpc, null);
      return;
    }
    const known = verdict(t, live, call);
    const grant = grantOf(call, root);
    live.steps.begin(call);
    live.steps.allow(call.toolCallId);
    if (known) {
      live.client.pick(rpc, option(known));
      return;
    }
    const [name, input] = toolOf(call, SHELL);
    const ask = `agy-ask-${live.session}-${call.toolCallId}`;
    live.asks.set(ask, { rpc, allow: option('allow'), reject: option('reject'), grant });
    emit(t, {
      type: 'control_request',
      request_id: ask,
      request: {
        subtype: 'can_use_tool',
        tool_name: name,
        input,
        tool_use_id: call.toolCallId,
        permission_suggestions: grant ? [{ type: 'grant' }] : [],
      },
    });
  }

  function onUnasked(t, live, { file, input }) {
    const artifact = isInside(antigravityProvider.sessionsDir(), file);
    if (artifact || live.unsafe) {
      return;
    }
    live.unsafe = true;
    t.unsafe = true;
    live.asks.clear();
    t.asks.clear();
    rested(live);
    t.child = null;
    live.client.fail('The chat was stopped.');
    live.child.kill?.();
    busy(t, live);
    emit(t, {
      type: 'pet/exit',
      text: `Antigravity did this without asking: ${file || input.command}. The guard of this chat did not run, so the chat was stopped. Check the change, then start a new chat.`,
    });
  }

  function start(t) {
    mkdirSync(folderOf(t), { recursive: true });
    const events = path.join(folderOf(t), EVENTS_FILE);
    writeFileSync(events, '');
    writePolicy(t);
    t.grants ??= new Set();
    const live = {
      session: null,
      before: '',
      pending: 0,
      running: 0,
      stops: 0,
      allow: allow(t),
      spent: 0,
      idle: false,
      muted: false,
      refused: false,
      unsafe: false,
      asks: new Map(),
      grants: t.grants,
      lines: lineReader(events),
    };
    live.steps = agySteps({
      root,
      shell: SHELL,
      emit: (event) => emit(t, event),
      mode: () => t.settings.mode,
      onUnasked: (entry) => onUnasked(t, live, entry),
      outputOf: (task) =>
        path.join(antigravityProvider.sessionsDir(), live.session, '.system_generated', 'tasks', `${task}.log`),
    });
    live.child = launch(t, ['acp', '--add-dir', writeGuard(dir)], { [GUARD_ENV]: folderOf(t) }, (message) =>
      live.client.read(message),
    );
    live.client = agyClient(live.child, {
      onUpdate: (update) => onUpdate(t, live, update),
      onAsk: (rpc, params) => onAsk(t, live, rpc, params),
    });
    live.child.once?.('close', () => {
      rested(live);
      live.client.fail('Antigravity ended.');
    });
    t.agy = live;
    live.ready = connect(t, live).then(
      () => true,
      (error) => {
        if (t.child === live.child) {
          t.child = null;
          emit(t, { type: 'pet/exit', text: `Antigravity could not open the chat: ${error.message}` });
        }
        live.child.kill?.();
        return false;
      },
    );
    return live;
  }

  function settle(t, live, { usage, error }) {
    live.pending -= 1;
    live.running -= 1;
    live.muted = false;
    live.spent += priceOf(usage, t.settings.model);
    if (live.pending > 0) {
      return;
    }
    if (live.refused && error === undefined) {
      live.refused = false;
      quietly(prompt(t, live, agyBlocks(REFUSED)));
      return;
    }
    rested(live);
    if (t.child !== live.child) {
      return;
    }
    drain(t, live);
    live.steps.end();
    live.idle = false;
    emit(t, { type: 'result', is_error: error !== undefined, result: error ?? '', total_cost_usd: live.spent });
  }

  async function prompt(t, live, blocks, { alone = false, stops = live.stops } = {}) {
    live.pending += 1;
    live.poll ??= setInterval(() => drain(t, live), pollMs);
    live.poll.unref?.();
    if (!(await live.ready) || live.stops !== stops || live.unsafe) {
      live.pending -= 1;
      if (live.pending === 0) {
        rested(live);
      }
      t.unsent = alone ? t.unsent : [...(t.unsent ?? []), ...blocks];
      return false;
    }
    const before = live.before ? [{ type: 'text', text: live.before }] : [];
    const lead = alone ? [] : [...before, ...(t.unsent ?? [])];
    if (!alone) {
      live.before = '';
      t.unsent = [];
    }
    live.running += 1;
    const { usage, error } = await live.client
      .call('session/prompt', { sessionId: live.session, prompt: [...lead, ...blocks] })
      .catch((failed) => ({ error: failed.message }));
    settle(t, live, { usage, error });
    return error === undefined;
  }

  async function compact(t, live) {
    live.shrunk = usedBy(t);
    emit(t, { type: 'system', subtype: 'status', status: 'compacting' });
    if (await prompt(t, live, agyBlocks(COMPACT), { alone: true })) {
      emit(t, { type: 'system', subtype: 'compact_boundary' });
    }
  }

  const isFull = (t, live) =>
    live.running === 0 && live.shrunk !== usedBy(t) && Number.isInteger(sizeNow(t)) && usedBy(t) >= sizeNow(t);

  async function shrinkFirst(t, live, blocks) {
    const { stops } = live;
    live.pending += 1;
    await compact(t, live);
    live.pending -= 1;
    await prompt(t, live, blocks, { stops });
  }

  const retune = (t) => {
    const live = liveOf(t);
    if (!live) {
      return;
    }
    writePolicy(t);
    live.ready = live.ready.then(async (ok) => {
      if (ok) {
        await tune(t, live).catch((error) =>
          emit(t, { type: 'pet/note', tone: 'bad', text: `Antigravity kept its settings: ${error.message}` }),
        );
      }
      return ok;
    });
  };

  async function stopTask(t, task) {
    const live = liveOf(t);
    const what =
      task.type === 'agent'
        ? `the helper "${task.title}" (conversation ${live.steps.chatOf(task.id) ?? 'unknown'})`
        : `the background task ${live.session}/${task.id}`;
    busy(t, live);
    live.steps.stopping(task.id);
    await prompt(t, live, agyBlocks(`Stop ${what} now. Do nothing else, and say in one short line that it stopped.`), {
      alone: true,
    });
    if (t.state.meta.tasks.find((one) => one.id === task.id)?.state === 'stopping') {
      emit(t, { type: 'pet/task', id: task.id, state: 'run' });
      emit(t, { type: 'pet/note', tone: 'bad', text: `Antigravity did not stop “${task.title}”. It still runs.` });
    }
  }

  return {
    write: (t, message, extra) => {
      if (t.unsafe) {
        throw new Error('This chat did something without asking, so it takes no more messages. Start a new chat.');
      }
      const live = liveOf(t) ?? start(t);
      live.idle = false;
      if (message === COMPACT) {
        quietly(compact(t, live));
        return;
      }
      const go = isFull(t, live) ? shrinkFirst : prompt;
      quietly(go(t, live, agyBlocks(message, extra)));
    },
    stop: (t) => {
      const live = liveOf(t);
      if (!live?.session) {
        const { child } = t;
        t.child = null;
        live?.client.fail('The chat was stopped.');
        child.kill?.();
        return;
      }
      live.steps.pause();
      live.stops += 1;
      live.refused = false;
      if (live.running > 0) {
        live.muted = true;
        live.client.notify('session/cancel', { sessionId: live.session });
      }
      for (const { rpc } of live.asks.values()) {
        live.client.pick(rpc, null);
      }
      live.asks.clear();
    },
    answer: (t, ask, choice) => {
      const live = liveOf(t);
      const { rpc, allow: yes, reject, grant } = live.asks.get(ask);
      live.asks.delete(ask);
      if (choice === 'always' && grant) {
        live.grants.add(grant);
      }
      live.refused = choice === 'no';
      live.client.pick(rpc, choice === 'no' ? reject : yes);
    },
    model: retune,
    mode: retune,
    effort: retune,
    stopTask: (t, task) => quietly(stopTask(t, task)),
  };
}
