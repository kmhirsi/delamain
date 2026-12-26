import { spawn as nodeSpawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  addMachine,
  findMachine,
  goodUser,
  hostSetups,
  knock,
  listDevices,
  listMachines,
  removeMachine,
  SELF,
  sendSetup,
  SETUP_FILE,
  setupScript,
  stopTrial,
  writeTrial,
} from '../../runner/interface-commands.mjs';
import { ActionError, guard, readBody, reply } from '../server/webui-http.mjs';
import { machinesModel } from './webui-machines.mjs';

const DEFAULT_PORT = 2222;

function sampleDevices(home) {
  try {
    return JSON.parse(readFileSync(path.join(home, '.claude', 'swarm-machines', 'devices.json'), 'utf8'));
  } catch {
    return [];
  }
}

function startDryRun({ root, spawn }, id) {
  const child = spawn(process.execPath, [SELF, 'machines', 'dry-run', id], {
    cwd: root,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.on('error', () => {});
  child.unref();
  return child.pid;
}

const noLogin = () => ({ run: async () => ({ code: 255, out: '', err: 'Connection refused' }), stop() {} });

export function machineTools({ root, home, spawn = nodeSpawn }) {
  if (path.resolve(home) !== path.resolve(homedir())) {
    return {
      devices: () => sampleDevices(home),
      send: () => null,
      start: () => process.pid,
      stop: () => false,
      knock: () => false,
      login: { connect: noLogin },
    };
  }
  return {
    devices: async () => listDevices(),
    send: async (machine) => sendSetup(machine, home),
    stop: (id) => stopTrial(id, home),
    start: (id) => startDryRun({ root, spawn }, id),
    knock: async (id) => knock(id, home),
    login: {},
  };
}

function known(id, home) {
  const machine = typeof id === 'string' ? findMachine(id, home) : null;
  if (!machine) {
    throw new ActionError('This machine is no longer there.');
  }
  return machine;
}

function added({ name, host, os = '', port = DEFAULT_PORT }, home) {
  if (![name, host, os].every((v) => typeof v === 'string')) {
    throw new ActionError('Send a name, an address and a system.');
  }
  try {
    return addMachine({ name, host, os, port }, home);
  } catch (error) {
    throw new ActionError(error.message);
  }
}

const post = (act) => async (req, res) => {
  try {
    guard(req);
    reply(res, 200, await act((await readBody(req)) ?? {}));
  } catch (error) {
    reply(res, error.name === 'ActionError' ? 400 : (error.status ?? 500), { error: error.message });
  }
};

const read = (make) => async (request) => {
  try {
    reply(request.res, 200, await make(request));
  } catch (error) {
    reply(request.res, 500, { error: error.message });
  }
};

export function machinesRoutes({ root, home, spawn, tools = machineTools({ root, home, spawn }) }) {
  const sent = new Map();
  const start = (id) => {
    const pid = tools.start(id);
    writeTrial(id, { pid, state: 'run', step: 0, startedAt: Date.now(), gates: [] }, home);
  };
  const setups = hostSetups({ home, ...tools.login });
  const send = async (machine) => {
    sent.set(machine.id, { state: 'sending' });
    try {
      const why = await tools.send(machine);
      sent.set(machine.id, why ? { state: 'failed', why } : { state: 'sent' });
    } catch (error) {
      sent.set(machine.id, { state: 'failed', why: error.message });
    }
  };
  const acts = {
    add(body) {
      const machine = added(body, home);
      start(machine.id);
      void send(machine);
      return { id: machine.id };
    },
    trial({ id }) {
      known(id, home);
      if (!tools.stop(id)) {
        start(id);
        return { ok: true };
      }
      throw new ActionError('Its dry run was still going, and is stopped now. Start it again.');
    },
    login({ id, user, password = '' }) {
      known(id, home);
      if (!goodUser(user) || typeof password !== 'string' || /[\r\n\0]/u.test(password)) {
        throw new ActionError('Send a user name, and a password of one line.');
      }
      if (setups.of(id)?.state === 'run') {
        throw new ActionError('It is being set up already.');
      }
      void setups.start(id, { user, password });
      return { ok: true };
    },
    async knock({ id }) {
      known(id, home);
      return { up: await tools.knock(id) };
    },
    remove({ id }) {
      known(id, home);
      setups.stop(id);
      tools.stop(id);
      removeMachine(id, home);
      sent.delete(id);
      return { ok: true };
    },
  };
  return {
    reads: {
      '/machines': read(() => machinesModel({ root, home, sent, settings: setups.of })),
      '/machines/devices': read(async () => {
        const taken = new Set(listMachines(home).map((m) => m.host));
        return { devices: (await tools.devices()).filter((d) => !taken.has(d.host)) };
      }),
      '/machines/setup': ({ res }) => {
        try {
          const script = setupScript(home);
          res.writeHead(200, {
            'content-type': 'text/x-shellscript; charset=utf-8',
            'content-disposition': `attachment; filename="${SETUP_FILE}"`,
            'cache-control': 'no-store',
          });
          res.end(script);
        } catch (error) {
          reply(res, 500, { error: error.message });
        }
      },
    },
    posts: Object.fromEntries(Object.entries(acts).map(([name, act]) => [`/machines/${name}`, post(act)])),
  };
}
