import { spawn as nodeSpawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { FINDINGS_COMMAND } from '../../health/index.mjs';
import { SERVER } from '../../mcp/home-mcp.mjs';
import { findClaude, inputLine, interruptLine, modeLine, modelLine } from '../../providers/claude.mjs';
import { passportOf } from '../home/webui-passport.mjs';
import { ID, readBoardConfig } from '../plan/webui-plan-turn.mjs';
import { attachLabels, passportLines, petMessage, readFiles, SYSTEM } from './pet-prompt.mjs';
import { emptyThread, FINDING_CALLS, PROPOSE_TOOL, reduce, SHOW_TOOL, WRITING_CALLS } from './pet-thread.mjs';

export const MODELS = ['haiku', 'sonnet', 'opus'];
export const EFFORTS = ['low', 'medium', 'high', 'max'];
export const MODES = ['default', 'acceptEdits', 'plan', 'auto'];
export const DEFAULTS = { model: 'sonnet', effort: 'medium', mode: 'default' };
const IDLE_MS = 30 * 60e3;
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit', ...WRITING_CALLS]);
const WAIT_MS = 25e3;
const LIST_MAX = 20;
const HOME_SERVER = path.join(import.meta.dirname, '../..', 'mcp', 'home-mcp.mjs');

export class PetError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'PetError';
    this.status = status;
  }
}

export function petArgs({ settings, session, allow = [], root = process.cwd() }) {
  const server = { command: process.execPath, args: [HOME_SERVER, path.resolve(root), FINDINGS_COMMAND] };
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
    '--permission-prompt-tool',
    'stdio',
    '--mcp-config',
    JSON.stringify({ mcpServers: { [SERVER]: server } }),
    '--settings',
    JSON.stringify({ permissions: { allow: [...allow, SHOW_TOOL, PROPOSE_TOOL, ...FINDING_CALLS] } }),
    '--append-system-prompt',
    SYSTEM,
  ];
}

export function answerLine(id, choice, ask) {
  const response =
    choice === 'no'
      ? { behavior: 'deny', message: 'The owner said no. Do not try it again; say what you would do instead.' }
      : {
          behavior: 'allow',
          updatedInput: ask.input,
          ...(choice === 'always' && ask.suggestions.length > 0 ? { updatedPermissions: ask.suggestions } : {}),
        };
  return `${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: id, response } })}\n`;
}

function childEnv() {
  const env = { ...process.env, SWARM_HEADLESS: '1' };
  delete env.CLAUDE_CODE_ENTRYPOINT;
  return env;
}

const NAMES = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus' };

export function petSessions({
  root,
  spawn = nodeSpawn,
  bin = null,
  passport = passportOf,
  picture = null,
  now = Date.now,
  idleMs = IDLE_MS,
  onEdit = null,
  dir = path.join(root, '.claude', 'swarm', 'pet'),
}) {
  const threads = new Map();

  const save = (t) => {
    mkdirSync(dir, { recursive: true });
    const { id, title, settings, state } = t;
    writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, title, settings, state, updated: now() }));
  };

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
    const t = make(id, saved.settings, saved.title);
    t.state = { ...saved.state, meta: { ...saved.state.meta, busy: false, draft: '' } };
    return t;
  };

  function make(id, settings, title = '') {
    const t = {
      id,
      title,
      settings: { ...DEFAULTS, ...settings },
      state: emptyThread(),
      child: null,
      waiters: new Set(),
      asks: new Map(),
      idle: null,
    };
    threads.set(id, t);
    return t;
  }

  const apply = (t, event) => {
    const next = reduce(t.state, event, { root, now: now() });
    if (next === t.state) {
      return;
    }
    t.state = next;
    for (const wake of t.waiters) {
      wake();
    }
    t.waiters.clear();
  };

  const onEvent = (t, event) => {
    if (event.type === 'control_request' && event.request?.subtype === 'can_use_tool') {
      t.asks.set(event.request_id, {
        input: event.request.input ?? {},
        suggestions: event.request.permission_suggestions ?? [],
      });
    }
    apply(t, event);
    const used = event.type === 'assistant' ? (event.message?.content ?? []) : [];
    if (used.some((c) => c?.type === 'tool_use' && EDIT_TOOLS.has(c.name))) {
      t.edited = true;
    }
    if (t.edited && (event.type === 'user' || event.type === 'result')) {
      t.edited = false;
      try {
        onEdit?.();
      } catch {}
    }
    if (event.type === 'result') {
      save(t);
      clearTimeout(t.idle);
      t.idle = setTimeout(() => t.child?.stdin?.end?.(), idleMs);
      t.idle.unref?.();
    }
  };

  function start(t) {
    const cfg = readBoardConfig(root);
    const argv = petArgs({ settings: t.settings, session: t.state.meta.session, allow: cfg?.swarm?.allow ?? [], root });
    const child = spawn(bin ?? findClaude(cfg), argv, {
      cwd: root,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: childEnv(),
    });
    t.child = child;
    apply(t, { type: 'pet/start', effort: t.settings.effort });
    let buf = '';
    let err = '';
    child.stdout?.on?.('data', (chunk) => {
      buf += String(chunk);
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        try {
          onEvent(t, JSON.parse(line));
        } catch {}
      }
    });
    child.stderr?.on?.('data', (chunk) => {
      err = `${err}${chunk}`.slice(-2000);
    });
    child.stdin?.on?.('error', () => {});
    const gone = (text) => {
      if (t.child !== child) {
        return;
      }
      t.child = null;
      t.asks.clear();
      apply(t, { type: 'pet/exit', text });
    };
    child.once?.('close', () => gone(err.trim().split('\n').at(-1)?.slice(0, 300) ?? ''));
    child.once?.('error', (error) => gone(`The agent could not start: ${error.message}`));
    return child;
  }

  const write = (t, line) => {
    const child = t.child ?? start(t);
    child.stdin.write(line);
  };

  const need = (id) => {
    const t = typeof id === 'string' && ID.test(id) ? load(id) : null;
    if (!t) {
      throw new PetError(404, 'There is no such chat.');
    }
    return t;
  };

  async function send({ id, text, attach, settings }) {
    const t = id ? need(id) : make(randomUUID(), settings, text.slice(0, 80));
    if (t.state.meta.busy) {
      throw new PetError(409, 'The agent is still on the last message. Stop it or wait.');
    }
    clearTimeout(t.idle);
    const files = await readFiles(root, attach.files);
    const first = t.state.items.length === 0;
    apply(t, { type: 'pet/you', text, attach: attachLabels(attach, files, attach.picture) });
    const shot = attach.picture && picture ? await picture(attach).catch(() => null) : null;
    if (attach.picture && !shot) {
      apply(t, { type: 'pet/note', text: 'The picture of the view could not be taken, so it goes without one.' });
    }
    const pass = first ? await Promise.resolve(passport(root)).then(passportLines, () => []) : [];
    const message = petMessage({ text, attach, files, picture: Boolean(shot), passport: pass });
    try {
      write(t, inputLine(message, shot ? [{ mediaType: 'image/png', data: shot }] : []));
    } catch (error) {
      apply(t, { type: 'pet/exit', text: error.message });
    }
    return { id: t.id };
  }

  function answer({ id, ask, choice }) {
    const t = need(id);
    const pending = t.asks.get(ask);
    if (!pending || !t.child) {
      throw new PetError(409, 'This question is no longer open.');
    }
    t.asks.delete(ask);
    t.child.stdin.write(answerLine(ask, choice, pending));
    apply(t, { type: 'pet/answered', id: ask, choice });
    return { ok: true };
  }

  function stop({ id }) {
    const t = need(id);
    if (t.child && t.state.meta.busy) {
      t.child.stdin.write(interruptLine());
      for (const [ask, pending] of t.asks) {
        t.child.stdin.write(answerLine(ask, 'no', pending));
        apply(t, { type: 'pet/answered', id: ask, choice: 'no' });
      }
      t.asks.clear();
      apply(t, { type: 'pet/stopped' });
    }
    return { ok: true };
  }

  function set({ id, model, mode, effort }) {
    const t = need(id);
    if (model && model !== t.settings.model) {
      t.settings.model = model;
      if (t.child) {
        t.child.stdin.write(modelLine(model));
      }
      apply(t, { type: 'pet/model', model });
      apply(t, {
        type: 'pet/note',
        text: `Now on ${NAMES[model]}. The next answer reads the chat again, so it costs a bit more.`,
      });
    }
    if (mode && mode !== t.settings.mode) {
      t.settings.mode = mode;
      if (t.child) {
        t.child.stdin.write(modeLine(mode));
      }
      apply(t, { type: 'pet/mode', mode });
    }
    if (effort && effort !== t.settings.effort) {
      if (t.state.meta.busy) {
        throw new PetError(409, 'Change the effort when the agent is done.');
      }
      t.settings.effort = effort;
      const child = t.child;
      t.child = null;
      child?.stdin?.end?.();
      apply(t, { type: 'pet/effort', effort });
    }
    save(t);
    return { ok: true };
  }

  function view({ id, since = -1, wait = WAIT_MS }) {
    const t = need(id);
    const answerNow = () => ({ id: t.id, settings: t.settings, ...t.state });
    if (t.state.seq !== since || wait <= 0) {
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

  function list() {
    let names = [];
    try {
      names = readdirSync(dir).filter((n) => n.endsWith('.json'));
    } catch {
      return [];
    }
    return names
      .map((n) => {
        try {
          const { id, title, updated } = JSON.parse(readFileSync(path.join(dir, n), 'utf8'));
          return { id, title, updated };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .toSorted((a, b) => b.updated - a.updated)
      .slice(0, LIST_MAX);
  }

  function close() {
    for (const t of threads.values()) {
      clearTimeout(t.idle);
      for (const wake of t.waiters) {
        wake();
      }
      t.child?.stdin?.end?.();
      t.child?.kill?.();
    }
  }

  return { send, answer, stop, set, view, list, close };
}
