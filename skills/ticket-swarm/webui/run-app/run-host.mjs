import { statSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { readAddress } from '../../mcp/run-app-tool.mjs';
import { addressReader, answers, freePort } from './run-address.mjs';
import { foundApps } from './run-found.mjs';
import { savedApps } from './run-saved.mjs';
import { stopTree } from './run-tree.mjs';
import { MAIN, treesOf } from './run-trees.mjs';

const LOOK_MS = 300;
const SLOW_MS = 20_000;
const NEXT_MS = 8000;
const PORT_FROM = 3001;
const LIVE = new Set(['start', 'on', 'stopping']);
const YELLOW = '33';

function endOf(cut, code) {
  if (cut) {
    return { state: 'off', tone: YELLOW, words: 'Stopped' };
  }
  return code === 0
    ? { state: 'off', tone: '90', words: 'Ended' }
    : { state: 'bad', tone: '31', words: `Ended with exit code ${code}` };
}

const keyOf = (app, tree) => `${app}@${tree}`;

const isFolder = (folder) => statSync(folder, { throwIfNoEntry: false })?.isDirectory() === true;

const shownAddress = (at) =>
  at ? { url: `${at.scheme}${at.host}:${at.port}${at.path}`, at: `${at.host}:${at.port}` } : null;

const briefOf = ({
  id,
  name,
  command,
  folder,
  address,
  from,
  source = null,
  runs = null,
  shell = null,
  variables,
}) => ({
  id,
  name,
  command,
  folder,
  address,
  from,
  source,
  runs,
  shell,
  variables: Object.entries(variables ?? {})
    .map(([key, value]) => `${key}=${value}`)
    .join('\n'),
});

export function runHost({
  root,
  home,
  tell,
  terminals,
  found = foundApps,
  trees = treesOf,
  stop = stopTree,
  answering = answers,
  port = freePort,
  saved = savedApps({ home, root }),
}) {
  const runs = new Map();
  const turns = new Map();
  let lead = null;

  const appsIn = (tree) => [...found(tree.folder), ...saved.read().apps];
  const treeOf = async (id) => {
    const list = await trees(root);
    const tree = list.find((one) => one.id === (id ?? MAIN));
    if (!tree) {
      throw new Error('This worktree is gone.');
    }
    return { list, tree };
  };
  const pickNow = async () => {
    const { pick } = saved.read();
    const { list, tree: main } = await treeOf(MAIN);
    const tree = list.find((one) => one.id === pick?.tree) ?? main;
    const app = pick ? appsIn(tree).find(({ id }) => id === pick.app) : null;
    const first = app ?? appsIn(main)[0] ?? null;
    return first ? { app: first.id, tree: app ? tree.id : MAIN, name: first.name } : null;
  };
  const shown = () =>
    Array.from(runs.values(), ({ key, app, name, tree, state, address, code, ids }) => ({
      key,
      app: app.id,
      name,
      tree: tree.id,
      branch: tree.branch,
      state,
      code,
      address: shownAddress(address),
      terminals: ids.filter(Boolean),
    }));
  const state = () => ({ t: 'runs', runs: shown(), pick: lead });
  const changed = () => tell(state());
  const refreshed = async () => {
    lead = await pickNow();
    changed();
  };

  const settle = (run, next) => {
    if (run.state !== next) {
      run.state = next;
      changed();
    }
  };

  async function follow(run, line) {
    const began = Date.now();
    const known = [run.given, run.own].filter(Boolean);
    const free = known.filter((at) => !run.busy.has(at.port));
    const last = line === run.lines.length - 1;
    const waits = known.length > 0 || run.app.serves === true;
    for await (const pause of Array.from({ length: Math.ceil((last ? 600_000 : NEXT_MS) / LOOK_MS) }, () => LOOK_MS)) {
      if (run.over || run.halted || run.ended[line] !== undefined) {
        return;
      }
      const candidates = [run.printed[line], ...(last ? free : [])].filter(Boolean);
      const there = await Promise.all(candidates.map(async (at) => ((await answering(at.port)) ? at : null)));
      const at = there.find(Boolean);
      if (at) {
        if (last && !run.over && !run.halted) {
          run.address = { ...at, path: run.given?.path ?? '' };
          run.state = 'on';
          changed();
        }
        return;
      }
      if (last && run.state === 'start' && (!waits || Date.now() - began > SLOW_MS)) {
        settle(run, 'on');
      }
      await sleep(pause, null, { ref: false });
    }
  }

  function finish(run, line, code) {
    run.ended[line] = code;
    run.wakes[line]?.();
    if (run.over) {
      return;
    }
    if (run.halted) {
      terminals.note(run.ids[line], YELLOW, 'Stopped');
      return;
    }
    const cut = terminals.interrupted(run.ids[line]);
    if (!cut && code === 0 && line < run.lines.length - 1) {
      return;
    }
    if (!cut && code === 0 && run.ids.some((id, at) => id && run.ended[at] === undefined)) {
      return;
    }
    run.over = true;
    run.address = null;
    const end = endOf(cut, code);
    run.code = cut ? null : code;
    run.state = end.state;
    terminals.note(run.ids[line], end.tone, end.words);
    changed();
    run.halting = stopAll(run);
  }

  const stopOne = async (id) => {
    const pid = terminals.pid(id);
    if (pid === null) {
      return;
    }
    await stop({ pid, ask: () => terminals.type(id, '\u0003') });
    terminals.kill(id);
  };

  const stopAll = (run) => Promise.all(run.ids.filter((id, at) => id && run.ended[at] === undefined).map(stopOne));

  async function halt(run) {
    if (run.over) {
      await run.halting;
      return;
    }
    run.halted = true;
    settle(run, 'stopping');
    run.halting ??= stopAll(run);
    await run.halting;
    if (!run.over) {
      run.over = true;
      run.address = null;
      settle(run, 'off');
    }
  }

  async function launch(run, { client, ask, old }) {
    const { app } = run;
    for await (const [line, command] of run.lines.entries()) {
      if (run.over || run.halted) {
        return;
      }
      const read = addressReader();
      const id = await terminals.open({
        client,
        ask: line === 0 ? ask : null,
        name: run.name,
        shell: app.shell ?? null,
        cwd: run.cwd,
        beside: run.ids[0] ?? null,
        replaces: old[line] ?? null,
        task: {
          key: run.key,
          command,
          variables: run.variables,
          branch: run.tree.branch,
          said: (data) => {
            if (app.serves !== false) {
              run.printed[line] ??= read(data);
            }
          },
          ended: (code) => finish(run, line, code),
        },
      });
      run.ids[line] = id;
      if (run.over || run.halted) {
        await stopOne(id);
        return;
      }
      changed();
      const looking = follow(run, line);
      if (line < run.lines.length - 1) {
        await Promise.race([
          looking,
          new Promise((resolve) => {
            run.wakes[line] = resolve;
          }),
        ]);
      }
    }
  }

  async function begin({ app, tree, client, ask }) {
    const key = keyOf(app.id, tree.id);
    const was = runs.get(key);
    if (was) {
      await halt(was);
    }
    const cwd = path.resolve(tree.folder, app.folder);
    if (path.relative(tree.folder, cwd).startsWith('..') || !isFolder(cwd)) {
      throw new Error(`There is no folder ${app.folder} in ${tree.branch ?? 'the repo'}.`);
    }
    const given = app.address ? readAddress(app.address) : null;
    const variables = { ...app.variables };
    let own = null;
    if (tree.id !== MAIN) {
      const from = Number(variables.PORT) || given?.port || PORT_FROM - 1;
      const taken = new Set(Array.from(runs.values(), (run) => run.own?.port).filter(Boolean));
      const free = await port(from + 1, taken);
      variables.PORT = String(free);
      own = { scheme: given?.scheme ?? 'http://', host: 'localhost', port: free, path: '' };
    }
    const busy = new Set();
    if (given && (await answering(given.port))) {
      busy.add(given.port);
    }
    const run = {
      key,
      app,
      name: tree.id === MAIN ? app.name : `${app.name}, agent`,
      tree,
      cwd,
      given,
      own,
      busy,
      variables,
      lines: app.command.split('\n'),
      ids: [],
      ended: [],
      printed: [],
      wakes: [],
      address: null,
      code: null,
      state: 'start',
      over: false,
      halted: false,
      halting: null,
    };
    runs.set(key, run);
    saved.choose(app.id, tree.id);
    lead = { app: app.id, tree: tree.id, name: app.name };
    changed();
    try {
      await launch(run, { client, ask, old: was?.ids ?? [] });
    } catch (error) {
      run.over = true;
      run.state = 'bad';
      changed();
      throw error;
    }
  }

  const inTurn = (key, act) => {
    const next = (turns.get(key) ?? Promise.resolve()).then(act, act);
    turns.set(key, next);
    return next;
  };

  const acts = {
    runs: async (client) => {
      lead ??= await pickNow();
      client.send(state());
    },
    'run-apps': async (client, { tree: wanted }) => {
      const { list, tree } = await treeOf(wanted);
      client.send({
        t: 'run-apps',
        tree: tree.id,
        trees: list.map(({ id, branch, folder }) => ({ id, branch, folder })),
        apps: appsIn(tree).map(briefOf),
        shells: await terminals.shells(),
      });
    },
    'run-start': async (client, { app: id, tree: wanted, seen = null, ask }) => {
      const { tree } = await treeOf(wanted);
      const app = appsIn(tree).find((one) => one.id === id);
      if (!app) {
        throw new Error('This command is gone from the repo.');
      }
      if (app.digest && !saved.isAllowed(app.id, app.digest)) {
        if (seen !== app.digest) {
          client.send({ t: 'run-check', app: briefOf(app), tree: tree.id, digest: app.digest });
          return;
        }
        saved.allow(app.id, app.digest);
      }
      await inTurn(keyOf(app.id, tree.id), () => begin({ app, tree, client, ask }));
    },
    'run-stop': async (client, { key }) => {
      const run = runs.get(key);
      if (run) {
        await halt(run);
      }
    },
    'run-pick': async (client, { app, tree }) => {
      const { tree: at } = await treeOf(tree);
      if (appsIn(at).some(({ id }) => id === app)) {
        saved.choose(app, at.id);
        await refreshed();
      }
    },
    'run-save': async (client, { app, from, ask }) => {
      const next = saved.save(app, { from });
      saved.choose(next.id, MAIN);
      await refreshed();
      client.send({ t: 'run-saved', app: next.id, ask });
    },
    'run-remove': async (client, { id, ask }) => {
      await Promise.all([...runs.values()].filter((run) => run.app.id === id).map(halt));
      saved.remove(id);
      await refreshed();
      client.send({ t: 'run-removed', ask });
    },
  };

  const left = async (terminal) => {
    const run = [...runs.values()].find(({ ids }) => ids.includes(terminal));
    if (!run) {
      return;
    }
    await halt(run);
    run.ids = run.ids.map((id) => (id === terminal ? null : id));
    if (run.ids.every((id) => id === null) && runs.get(run.key) === run) {
      runs.delete(run.key);
    }
    changed();
  };

  const close = async () => {
    await Promise.all([...runs.values()].filter(({ state: now }) => LIVE.has(now)).map(halt));
  };
  return { acts, left, close };
}
