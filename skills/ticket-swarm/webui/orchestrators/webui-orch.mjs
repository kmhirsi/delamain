// The orchestrators of the Web UI (auto mode): one detached print turn at a time per parent, and the
// chats it can show.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { configPath, loadConfig } from '../../../update-gh-board/board.mjs';
import { ORCH_MODES, permissionModeOf } from '../../providers/claude.mjs';
import { getProvider, listProviders } from '../../providers/index.mjs';
import { choiceFile, choiceOf } from '../../runner/ladder/backup.mjs';
import { writePause } from '../../runner/pause/pause.mjs';
import { requestProvider } from '../../runner/commands/manual.mjs';
import { allowedModels, resolveModelChoice } from '../model/webui-providers.mjs';
import { deliverAnswers } from './webui-orch-answers.mjs';
import { parentCost } from './webui-orch-cost.mjs';
import { feedOptimizer, feedQuestions, feedRecords, optimizerSwitch } from './webui-orch-feed.mjs';
import { spendLedger } from './webui-orch-spend.mjs';
import { autoMergeOn, setAutoMerge } from '../../runner/commands/automerge.mjs';
import { demonstratorOn, setDemonstrator } from '../../runner/demo/demo-setting.mjs';
import { processAlive, readJson, unfinished } from '../../runner/files.mjs';
import { hiddenSpawn, hostedSpawn } from '../../runner/run-files/hidden.mjs';
import { bringBackMessage, endLanded, terminalParents } from './webui-orch-life.mjs';
import { OrchError, orchPrompt, processes, records } from './webui-procs.mjs';
import { setDefaultProvider } from './webui-orch-default.mjs';
import { chatOf, sessionList, terminalOf } from '../model/webui-transcripts.mjs';

const TEXT_MAX = 8000;

/** `cfg` with the mode that the owner chose in the Web UI, if any. */
function withMode(cfg, mode) {
  return mode ? { ...cfg, swarm: { ...cfg?.swarm, autoMode: false, permissionMode: mode } } : cfg;
}

function safeConfig(root) {
  try {
    return loadConfig(root);
  } catch {
    return readJson(configPath(root)) ?? {};
  }
}

/** The model of a start that names none: `swarm.orchestrator.model`, else Opus. */
const defaultModel = (cfg) => cfg?.swarm?.orchestrator?.model || 'opus';

/**
 * The CLI arguments that start the orchestrator of `parent` on Provider `providerId` (else the repo default); its
 * runner uses Provider `run` (else the same one). `note` is the owner's note, part of the first prompt.
 */
export function orchArgv(parent, model, cfg, providerId, run, note) {
  const provider = getProvider(cfg, providerId);
  const prompt = orchPrompt(parent, run ?? provider.id, note);
  return provider.orchArgs({ prompt, model: model ?? defaultModel(cfg), cfg });
}

/** The CLI arguments that send `text` to session `sessionId` of Provider `providerId` (else the repo default). */
export function resumeArgv(sessionId, text, cfg, providerId) {
  return getProvider(cfg, providerId).resumeArgs({ sessionId, text, model: undefined, cfg });
}

/** The CLI arguments of the one live process of Provider `providerId` (else the repo default) for a session. */
export function liveArgv({ sessionId, model, provider: providerId, permissionMode }, cfg) {
  const provider = getProvider(cfg, providerId);
  const chosen = sessionId ? undefined : (model ?? defaultModel(cfg));
  return provider.liveArgs({ sessionId, model: chosen, cfg: withMode(cfg, permissionMode) });
}

function parentArg(value) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new OrchError(400, 'The parent must be an issue number.');
  }
  return value;
}

const IMAGES_MAX = 5;
const IMAGE_BYTES_MAX = 5 * 1024 * 1024;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

/** The decoded size of base64 `data`, or null when it is no base64. */
function base64Bytes(data) {
  if (typeof data !== 'string' || data.length === 0 || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(data)) {
    return null;
  }
  return (data.length / 4) * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
}

/** The images of a message: at most 5, each of at most 5 MB, as `{ mediaType, data }` with base64 data. */
export function imagesArg(value = []) {
  if (!Array.isArray(value) || value.length > IMAGES_MAX) {
    throw new OrchError(400, `Send at most ${IMAGES_MAX} images.`);
  }
  return value.map((image) => {
    const size = base64Bytes(image?.data);
    if (!IMAGE_TYPES.includes(image?.mediaType) || size === null || size > IMAGE_BYTES_MAX) {
      throw new OrchError(400, `An image must be ${IMAGE_TYPES.join(', ')} base64 of at most 5 MB.`);
    }
    return { mediaType: image.mediaType, data: image.data };
  });
}

/** The text of a message; it may be empty when `allowEmpty` (the message has an image). */
function textArg(value, allowEmpty = false) {
  const text = typeof value === 'string' ? value.trim() : '';
  // A text that starts with "-" would be read as an option of claude.
  if ((!text && !allowEmpty) || text.length > TEXT_MAX || text.includes('\0') || text.startsWith('-')) {
    throw new OrchError(400, `Write a message of at most ${TEXT_MAX} characters that does not start with "-".`);
  }
  return text;
}

/** The owner's note of a start, trimmed; empty for none. */
function noteArg(value = '') {
  const note = typeof value === 'string' ? value.trim() : null;
  if (note === null || note.length > TEXT_MAX || note.includes('\0')) {
    throw new OrchError(400, `The note must be a text of at most ${TEXT_MAX} characters.`);
  }
  return note;
}

/**
 * The Provider of a new orchestrator of `parent`: `asked`, else the saved one of run `p<parent>`, else the repo
 * default. `asked` replaces the saved one only when every ticket of the run is done or closed.
 */
function providerArg(root, cfg, parent, asked) {
  const given = asked !== undefined && asked !== null && asked !== '';
  if (given && !listProviders().includes(asked)) {
    throw new OrchError(400, `The provider must be one of ${listProviders().join(', ')}.`);
  }
  const run = readJson(path.join(root, '.claude', 'swarm', `p${parent}.json`));
  // A pending `provider` change names the priority of the run already.
  const request = readJson(choiceFile(path.join(root, '.claude', 'swarm'), `p${parent}`));
  const { priority } = choiceOf(run, request);
  if (given && priority && asked !== priority && unfinished(run)) {
    throw new OrchError(400, `Run p${parent} uses provider "${priority}", not "${asked}", until it is finished.`);
  }
  return getProvider(cfg, given ? asked : priority).id;
}

/**
 * The Provider that the orchestrator of run `run` belongs on: the backup while a ticket runs on it, else the
 * priority one.
 */
function wantedProvider(run) {
  const away = Object.values(run.tickets ?? {}).find(
    (T) => T.phase === 'running' && T.provider && T.provider !== run.provider,
  );
  return away?.provider ?? run.provider;
}

/**
 * The move that the orchestrator `record` has to make after a Provider switch of its run, else null. It returns to
 * the priority Provider only from a session that a switch started. A stopped one stays, and so does a live turn of
 * the owner's message.
 */
function dueMove(root, procs, record) {
  const run = readJson(path.join(root, '.claude', 'swarm', `p${record.parent}.json`));
  if (!run?.provider || record.stopped || record.ended || (record.mode === 'chat' && procs.live(record))) {
    return null;
  }
  const to = wantedProvider(run);
  const back = to === run.provider;
  return to === record.provider || (back && !record.moved) ? null : { provider: to, run: run.provider };
}

/** Moves each orchestrator after its run switched Provider. A move that failed is not tried again. */
function follower({ root, store, procs, readCfg }) {
  const failed = new Set();
  const moveOne = (record) => {
    const due = dueMove(root, procs, record);
    const key = `${record.parent}:${record.startedAt}:${due?.provider}`;
    if (!due || failed.has(key)) {
      return;
    }
    try {
      const cfg = readCfg();
      const choice = record.model ?? 'opus';
      const model = resolveModelChoice(choice, cfg, due.provider) ?? resolveModelChoice('opus', cfg, due.provider);
      procs.move(record, { ...due, model, choice });
    } catch (error) {
      failed.add(key);
      appendFileSync(`${path.resolve(root, record.stream)}.err`, `${error.message}\n`);
    }
  };
  return () => {
    for (const record of store.all()) {
      moveOne(record);
    }
  };
}

/** The model, Provider and runner Provider of a new session that takes over from `record`. */
function successor(root, readCfg, record) {
  const cfg = readCfg();
  const id = getProvider(cfg, record.provider).id;
  const choice = record.model ?? defaultModel(cfg);
  const model = resolveModelChoice(choice, cfg, id) ?? resolveModelChoice('opus', cfg, id);
  const run = readJson(path.join(root, '.claude', 'swarm', `p${record.parent}.json`))?.provider ?? id;
  return { model, choice, provider: id, run };
}

/** Refuses a second orchestrator of a parent that one in a terminal runs. */
function refuseTerminal(root, store, parent) {
  const dir = path.join(root, '.claude', 'swarm');
  if (terminalParents(dir, store.all(), new Date(), processAlive).has(parent)) {
    throw new OrchError(409, `#${parent} is orchestrated from a terminal.`);
  }
}

/** The `{ action, parent, model?, provider?, text?, pause?, optimizer? }` requests of the page. */
function actions({ root, store, procs, readCfg }) {
  const ACTIONS = {
    start: (parent, { model: named, provider, backup, optimizer, note }) => {
      const text = noteArg(note);
      refuseTerminal(root, store, parent);
      const cfg = readCfg();
      const model = named ?? defaultModel(cfg);
      const id = providerArg(root, cfg, parent, provider);
      const resolved = resolveModelChoice(model, cfg, id);
      if (!resolved) {
        throw new OrchError(400, `The model must be one of ${allowedModels(cfg, id).join(', ')}.`);
      }
      const record = procs.start({ parent, model: resolved, choice: model, provider: id, note: text });
      // The runner that the orchestrator starts takes the switches of the page from this request.
      if (typeof backup === 'boolean' || typeof optimizer === 'boolean') {
        requestProvider(root, `p${parent}`, { backup, optimizer });
      }
      return { record };
    },
    send: (parent, { text, images }) => {
      const given = imagesArg(images);
      return procs.send(parent, textArg(text, given.length > 0), given);
    },
    interrupt: (parent) => procs.interrupt(parent),
    mode: (parent, { mode }) => procs.setMode(parent, mode),
    stop: (parent, { pause }) => {
      const result = procs.stop(parent);
      if (pause !== true) {
        return result;
      }
      const request = { mode: 'soft', until: null, reason: 'stopped with its orchestrator', by: 'user' };
      writePause(path.join(root, '.claude', 'swarm'), `p${parent}`, request);
      return { ...result, paused: true };
    },
    'bring-back': (parent) =>
      procs.bringBack(parent, bringBackMessage(parent), (record) => successor(root, readCfg, record)),
    // The switch of the Delegate dialog, for a run that was delegated already.
    optimizer: (parent, { optimizer }) => {
      if (typeof optimizer !== 'boolean') {
        throw new OrchError(400, 'The optimizer flag must be true or false.');
      }
      requestProvider(root, `p${parent}`, { optimizer });
      return { optimizer };
    },
  };
  return (body) => {
    if (!Object.hasOwn(ACTIONS, body?.action ?? '')) {
      throw new OrchError(400, `Unknown action "${body?.action}".`);
    }
    return ACTIONS[body.action](parentArg(body.parent), body);
  };
}

export { ORCH_DENY, ORCH_MODES, permissionModeOf, projectDir } from '../../providers/claude.mjs';

/** Ends one process, not its children. */

const killOne = (pid) => process.kill(pid, 'SIGKILL');

/**
 * The orchestrators and chats of the repo `root`. `changed` runs when a process ends.
 * `exec` runs the board script for the Cost of a parent; without it the board is not written.
 * `hosted` starts the process of a Provider with live input (through the hidden host, unless `spawn` is faked).
 * @param {{ root: string, home?: string, spawn?: Function, hosted?: Function, kill?: (pid: number) => void, changed: () => void,
 *   exec?: import('../server/webui-control.mjs').Exec }} options
 */
export function orchestrators({
  root,
  home = homedir(),
  spawn = hiddenSpawn,
  hosted = spawn === hiddenSpawn ? hostedSpawn : spawn,
  kill = killOne,
  changed,
  exec,
}) {
  const dir = path.join(root, '.claude', 'swarm', 'orch');
  const settings = path.join(dir, 'settings.json');
  const store = records(dir);
  const readCfg = () => safeConfig(root);
  const providerId = () => getProvider(readCfg()).id;
  const adapter = (id) => getProvider(readCfg(), id);
  const folderFor = (id) => adapter(id).sessionsDir?.(home, root) ?? null;
  const saved = () => readJson(settings) ?? {};
  const save = (change) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(settings, JSON.stringify({ ...saved(), ...change }));
  };
  const turnCfg = () => withMode(readCfg(), saved().permissionMode);
  const argv = {
    live: (request) => liveArgv(request, turnCfg()),
    start: (parent, model, id, run, note) => orchArgv(parent, model, turnCfg(), id, run, note),
    resume: (sessionId, text, id) => resumeArgv(sessionId, text, turnCfg(), id),
  };
  const procs = processes({ root, dir, store, spawn, hosted, kill, alive: processAlive, changed, argv });
  const follow = follower({ root, store, procs, readCfg });
  const written = exec && parentCost({ root, exec });
  const settle = spendLedger({ root, dir, store, readCfg, written });
  const act = actions({ root, store, procs, readCfg });
  const modeOf = (r) =>
    adapter(r.provider).capabilities?.liveInput ? permissionModeOf(withMode(turnCfg(), r.permissionMode)) : null;
  const summary = (r) => ({
    parent: r.parent,
    live: procs.live(r),
    busy: procs.busy(r),
    mode: modeOf(r),
    queued: procs.queued(r.parent),
    startedAt: r.startedAt,
    provider: r.provider ?? providerId(),
    state: procs.state(r),
    newSession: r.newSession === true,
    asked: r.runner?.asked === true,
    question: r.runner?.question ?? null,
  });
  return {
    act: (body) => {
      settle();
      return act(body);
    },
    /** The Provider that a start of `parent` with `asked` uses; throws an OrchError for a refused one. */
    providerOf: (parent, asked) => providerArg(root, readCfg(), parent, asked),
    config: readCfg,
    /**
     * End each orchestrator whose feature landed or has its PR open (`boards`: those of GitHub), follow each
     * Provider switch, send the queued messages, then each answer to a question that
     * its tool call no longer waits for.
     */
    drain: (boards = []) => {
      settle();
      endLanded({ root, store, procs, boards });
      follow();
      procs.drain();
      deliverAnswers(root, {
        live: (parent) => procs.live(store.get(parent)) || procs.queued(parent) > 0,
        send: (parent, text) => procs.send(parent, text),
      });
    },
    /** The setting "Show orchestrator chats": no transcript text leaves the server while it is off. */
    chats: () => saved().chats === true,
    setChats: (on) => save({ chats: on }),
    /** The mode of the next turn; null for a provider with no permission modes. */
    permissionMode: () => (providerId() === 'claude' ? permissionModeOf(turnCfg()) : null),
    setPermissionMode: (mode) => {
      if (!ORCH_MODES.includes(mode)) {
        throw new OrchError(400, `The permission mode must be one of ${ORCH_MODES.join(', ')}.`);
      }
      save({ permissionMode: mode });
    },
    /** `swarm.autoMerge` of the board config: merge a finished parent into the default branch. */
    autoMerge: () => autoMergeOn(readCfg()),
    setAutoMerge: (on) => {
      if (typeof on !== 'boolean') {
        throw new OrchError(400, 'The autoMerge setting must be true or false.');
      }
      setAutoMerge(root, on);
    },
    /** `swarm.demonstrator` of the board config: whether a finished ticket is shown by the demonstrator. */
    demonstrator: () => demonstratorOn(readCfg()),
    setDemonstrator: (on) => {
      if (typeof on !== 'boolean') {
        throw new OrchError(400, 'The demonstrator setting must be true or false.');
      }
      setDemonstrator(root, on);
    },
    /** `swarm.provider` of the board config: the default Provider of new runs and chats. */
    setDefaultProvider: (id) => {
      if (!listProviders().includes(id)) {
        throw new OrchError(400, `The provider must be one of ${listProviders().join(', ')}.`);
      }
      setDefaultProvider(root, id, { home });
    },
    /** The orchestrators, with no transcript text; the newest first. */
    list: () =>
      store
        .all()
        .toSorted((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
        .map((record) => summary(record)),
    /**
     * The session records of the orchestrator of `parent`, for its feed, with no transcript text while chats are
     * off; its questions and the optimizer switch of its run.
     */
    feed: (parent) => {
      const chats = saved().chats === true;
      const record = store.get(parent);
      return {
        chats,
        live: record ? procs.live(record) : false,
        busy: record ? procs.busy(record) : false,
        mode: record ? modeOf(record) : null,
        records: feedRecords({ root, dir, record: store.get(parent), adapter, chats }, parent),
        questions: feedQuestions(root, parent),
        optimizer: optimizerSwitch(root, parent),
        optimizerRows: feedOptimizer(root, parent),
      };
    },
    chat: (id) => chatOf({ root, folderFor, adapter, store, procs }, id),
    terminal: (id) => terminalOf({ folderFor, adapter, store, procs }, id),
    /** The interactive sessions of every Provider, the newest first. */
    sessions: () => {
      const skip = new Set(store.all().flatMap((r) => [r, ...(r.earlier ?? [])].map((s) => s.sessionId)));
      return listProviders()
        .flatMap((provider) =>
          sessionList(folderFor(provider), skip, adapter(provider)).map((s) => Object.assign(s, { provider })),
        )
        .toSorted((a, b) => b.t.localeCompare(a.t));
    },
  };
}
