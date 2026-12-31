import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { configPath, loadConfig } from '../../../update-gh-board/board.mjs';
import { getProvider, listProviders, ORCH_MODES, permissionModeOf } from '../../providers/index.mjs';
import {
  choiceFile,
  choiceOf,
  autoMergeOn,
  setAutoMerge,
  demonstratorOn,
  setDemonstrator,
  processAlive,
  readJson,
  unfinished,
} from '../../runner/interface-files.mjs';
import { writePause } from '../../runner/interface-decisions.mjs';
import { requestProvider, requestSlots } from '../../runner/interface-commands.mjs';
import { allowedModels, resolveModelChoice } from '../model/webui-providers.mjs';
import { deliverAnswers } from './webui-orch-answers.mjs';
import { parentCost } from './webui-orch-cost.mjs';
import { feedOptimizer, feedQuestions, feedRecords, optimizerSwitch } from './webui-orch-feed.mjs';
import { spendLedger } from './webui-orch-spend.mjs';
import { hiddenSpawn, hostedSpawn } from '../../runner/interface-processes.mjs';
import {
  bringBackMessage,
  endLanded,
  sendBack,
  sendBackMessage,
  tellLandings,
  terminalParents,
} from './webui-orch-life.mjs';
import { STOPPED_TOO, liftStopped, tellPauses } from './webui-orch-pause.mjs';
import { OrchError, orchPrompt, processes, records } from './webui-procs.mjs';
import { sizeOfAll } from '../pet/chat-size.mjs';
import { setDefaultProvider } from './webui-orch-default.mjs';
import { chatOf, sessionList, terminalOf } from '../model/webui-transcripts.mjs';

const TEXT_MAX = 8000;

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

const defaultModel = (cfg) => cfg?.swarm?.orchestrator?.model || 'tier3';

export function orchArgv(parent, model, cfg, providerId, run, note) {
  const provider = getProvider(cfg, providerId);
  const prompt = orchPrompt(parent, run ?? provider.id, note);
  return provider.orchArgs({ prompt, model: model ?? defaultModel(cfg), cfg });
}

export function resumeArgv(sessionId, text, cfg, providerId) {
  return getProvider(cfg, providerId).resumeArgs({ sessionId, text, model: undefined, cfg });
}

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

function base64Bytes(data) {
  if (typeof data !== 'string' || data.length === 0 || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(data)) {
    return null;
  }
  return (data.length / 4) * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
}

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

function textArg(value, allowEmpty = false) {
  const text = typeof value === 'string' ? value.trim() : '';
  if ((!text && !allowEmpty) || text.length > TEXT_MAX || text.includes('\0') || text.startsWith('-')) {
    throw new OrchError(400, `Write a message of at most ${TEXT_MAX} characters that does not start with "-".`);
  }
  return text;
}

function noteArg(value = '') {
  const note = typeof value === 'string' ? value.trim() : null;
  if (note === null || note.length > TEXT_MAX || note.includes('\0')) {
    throw new OrchError(400, `The note must be a text of at most ${TEXT_MAX} characters.`);
  }
  return note;
}

function providerArg(root, cfg, parent, asked) {
  const given = asked !== undefined && asked !== null && asked !== '';
  if (given && !listProviders().includes(asked)) {
    throw new OrchError(400, `The provider must be one of ${listProviders().join(', ')}.`);
  }
  const run = readJson(path.join(root, '.claude', 'swarm', `p${parent}.json`));
  const request = readJson(choiceFile(path.join(root, '.claude', 'swarm'), `p${parent}`));
  const { priority } = choiceOf(run, request);
  if (given && priority && asked !== priority && unfinished(run)) {
    throw new OrchError(400, `Run p${parent} uses provider "${priority}", not "${asked}", until it is finished.`);
  }
  return getProvider(cfg, given ? asked : priority).id;
}

function wantedProvider(run) {
  const away = Object.values(run.tickets ?? {}).find(
    (T) => T.phase === 'running' && T.provider && T.provider !== run.provider,
  );
  return away?.provider ?? run.provider;
}

function dueMove(root, procs, record) {
  const run = readJson(path.join(root, '.claude', 'swarm', `p${record.parent}.json`));
  if (!run?.provider || record.stopped || record.ended || (record.mode === 'chat' && procs.live(record))) {
    return null;
  }
  const to = wantedProvider(run);
  const back = to === run.provider;
  return to === record.provider || (back && !record.moved) ? null : { provider: to, run: run.provider };
}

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
      const choice = record.model ?? 'tier3';
      const model = resolveModelChoice(choice, cfg, due.provider) ?? resolveModelChoice('tier3', cfg, due.provider);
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

function successor(root, readCfg, record) {
  const cfg = readCfg();
  const id = getProvider(cfg, record.provider).id;
  const choice = record.model ?? defaultModel(cfg);
  const model = resolveModelChoice(choice, cfg, id) ?? resolveModelChoice('tier3', cfg, id);
  const run = readJson(path.join(root, '.claude', 'swarm', `p${record.parent}.json`))?.provider ?? id;
  return { model, choice, provider: id, run };
}

function refuseTerminal(root, store, parent) {
  const dir = path.join(root, '.claude', 'swarm');
  if (terminalParents(dir, store.all(), new Date(), processAlive).has(parent)) {
    throw new OrchError(409, `#${parent} is orchestrated from a terminal.`);
  }
}

function actions({ root, store, procs, readCfg }) {
  const ACTIONS = {
    start: (parent, { model: named, provider, backup, optimizer, note, slots }) => {
      const text = noteArg(note);
      refuseTerminal(root, store, parent);
      const cfg = readCfg();
      const model = named ?? defaultModel(cfg);
      const id = providerArg(root, cfg, parent, provider);
      const resolved = resolveModelChoice(model, cfg, id);
      if (!resolved) {
        throw new OrchError(400, `The model must be one of ${allowedModels(cfg, id).join(', ')}.`);
      }
      liftStopped(root, parent);
      const record = procs.start({ parent, model: resolved, choice: model, provider: id, note: text });
      if (typeof backup === 'boolean' || typeof optimizer === 'boolean') {
        requestProvider(root, `p${parent}`, { backup, optimizer });
      }
      if (slots !== undefined) {
        requestSlots(root, `p${parent}`, slots);
      }
      return { record };
    },
    send: (parent, { text, images }) => {
      const given = imagesArg(images);
      return procs.send(parent, textArg(text, given.length > 0), given);
    },
    'send-back': (parent, { text }) => {
      const words = textArg(text);
      return sendBack(root, parent, (n) => {
        if (store.get(n)?.sessionId || procs.live(store.get(n))) {
          procs.send(n, sendBackMessage(n, words));
        } else {
          ACTIONS.start(n, { note: sendBackMessage(n, words) });
        }
      });
    },
    interrupt: (parent) => procs.interrupt(parent),
    mode: (parent, { mode }) => procs.setMode(parent, mode),
    stop: (parent, { pause }) => {
      const result = procs.stop(parent);
      if (pause !== true) {
        return result;
      }
      const request = { mode: 'soft', until: null, reason: STOPPED_TOO, by: 'user' };
      writePause(path.join(root, '.claude', 'swarm'), `p${parent}`, request);
      return { ...result, paused: true };
    },
    'bring-back': (parent) => {
      const back = procs.bringBack(parent, bringBackMessage(parent), (record) => successor(root, readCfg, record));
      liftStopped(root, parent);
      return back;
    },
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

export { ORCH_DENY, ORCH_MODES, permissionModeOf, projectDir } from '../../providers/index.mjs';

const killOne = (pid) => process.kill(pid, 'SIGKILL');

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
  const turnCfg = () => withMode({ ...readCfg(), chatSize: sizeOfAll(root) }, saved().permissionMode);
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
    providerOf: (parent, asked) => providerArg(root, readCfg(), parent, asked),
    config: readCfg,
    drain: (boards = []) => {
      settle();
      endLanded({ root, store, procs, boards });
      tellPauses({ root, store, procs });
      tellLandings({ root, store, procs });
      follow();
      procs.drain();
      deliverAnswers(root, {
        live: (parent) => procs.live(store.get(parent)) || procs.queued(parent) > 0,
        send: (parent, text) => procs.send(parent, text),
      });
    },
    chats: () => saved().chats === true,
    setChats: (on) => save({ chats: on }),
    permissionMode: () => (providerId() === 'claude' ? permissionModeOf(turnCfg()) : null),
    setPermissionMode: (mode) => {
      if (!ORCH_MODES.includes(mode)) {
        throw new OrchError(400, `The permission mode must be one of ${ORCH_MODES.join(', ')}.`);
      }
      save({ permissionMode: mode });
    },
    autoMerge: () => autoMergeOn(readCfg()),
    setAutoMerge: (on) => {
      if (typeof on !== 'boolean') {
        throw new OrchError(400, 'The autoMerge setting must be true or false.');
      }
      setAutoMerge(root, on);
    },
    demonstrator: () => demonstratorOn(readCfg()),
    setDemonstrator: (on) => {
      if (typeof on !== 'boolean') {
        throw new OrchError(400, 'The demonstrator setting must be true or false.');
      }
      setDemonstrator(root, on);
    },
    setDefaultProvider: (id) => {
      if (!listProviders().includes(id)) {
        throw new OrchError(400, `The provider must be one of ${listProviders().join(', ')}.`);
      }
      setDefaultProvider(root, id, { home });
    },
    list: () =>
      store
        .all()
        .toSorted((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
        .map((record) => summary(record)),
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
