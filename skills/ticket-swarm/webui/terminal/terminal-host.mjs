import { randomBytes } from 'node:crypto';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { joinItems, ownItems, shellItems } from './terminal-complete.mjs';
import { terminalHistory } from './terminal-history.mjs';
import { findProfiles } from './terminal-profiles.mjs';
import { PC_ONLY } from './terminal-access.mjs';
import { loadPty, sizeOf, terminalSession } from './terminal-session.mjs';

const TERMINALS_MAX = 24;
const EARLY_MS = 120;
const AGENTS = { claude: 'claude', antigravity: 'agy' };
const NO_PART = 'The terminal part of Delamain is not installed for this system.';
const INPUT_MAX = 512 * 1024;

const newId = () => randomBytes(4).toString('hex');

const isFolder = (folder) => {
  try {
    return Boolean(folder) && statSync(folder).isDirectory();
  } catch {
    return false;
  }
};

const recalled = (session) => ({ t: 'history', id: session.id, items: session.recall().slice(0, 3000) });

export function terminalHost({
  root,
  home,
  settings,
  pairs,
  recheck,
  version = '',
  pty = loadPty(),
  profiles = findProfiles,
}) {
  const history = terminalHistory(home, { userHome: homedir() });
  const sessions = new Map();
  const clients = new Set();
  let found = null;
  const shells = async () => {
    found ??= profiles();
    return found;
  };
  const tell = (message) => {
    for (const client of clients) {
      client.send(message);
    }
  };
  const listed = () => ({ t: 'terminals', terminals: [...sessions.values()].map((one) => one.brief()) });
  const heard = (message) => {
    if (message.t === 'recall') {
      const session = sessions.get(message.id);
      if (session) {
        tell(recalled(session));
      }
      return;
    }
    tell(message);
  };
  const settingsNow = (client) => ({
    t: 'settings',
    settings: settings.read(),
    pc: !client.remote,
    browsers: pairs.count(),
  });
  const pick = async (asked) => {
    const list = await shells();
    const { profile } = settings.read();
    return list.find(({ id }) => id === asked) ?? list.find(({ id }) => id === profile) ?? list[0] ?? null;
  };

  const ACTS = {
    hello: async (client) => {
      const list = await shells();
      client.send({
        t: 'hello',
        ready: pty !== null,
        profiles: list.map(({ id, name, icon, detail, kind }) => ({ id, name, icon, detail, kind })),
        root,
      });
      client.send(settingsNow(client));
      client.send(listed());
      for (const session of sessions.values()) {
        client.send(recalled(session));
      }
    },
    open: async (client, { profile: asked, beside, group, size, ask, agent = null }) => {
      if (agent !== null && !Object.hasOwn(AGENTS, agent)) {
        client.send({ t: 'error', ask, text: 'Delamain does not know this agent.' });
        return;
      }
      if (pty === null) {
        client.send({ t: 'error', ask, text: NO_PART });
        return;
      }
      if (sessions.size >= TERMINALS_MAX) {
        client.send({ t: 'error', ask, text: `${TERMINALS_MAX} terminals are open. Close one first.` });
        return;
      }
      const near = sessions.get(beside);
      const profile = await pick(asked ?? near?.profile.id);
      if (profile === null) {
        client.send({ t: 'error', ask, text: 'No shell was found on this machine.' });
        return;
      }
      const from = near?.folder().host;
      const cwd = agent === null && isFolder(from) ? from : root;
      const command = AGENTS[agent] ?? null;
      const id = newId();
      try {
        const session = terminalSession({
          id,
          group: sessions.get(group)?.brief().group ?? id,
          profile,
          cwd,
          size: sizeOf(size),
          prompt: settings.read().prompt,
          history,
          pty,
          tell: heard,
          version,
          first: command,
          name: command,
        });
        sessions.set(id, session);
        tell({ t: 'opened', terminal: session.brief(), ask, by: client.id });
        tell(recalled(session));
      } catch (error) {
        client.send({ t: 'error', ask, text: `${profile.name} did not start: ${error.message}` });
      }
    },
    show: (client, { id, size }) => {
      const session = sessions.get(id);
      if (session) {
        session.resize(size, client.send);
        session.show(client.send);
      }
    },
    hide: (client, { id }) => sessions.get(id)?.leave(client.send),
    ack: (client, { id, n }) => sessions.get(id)?.ack(client.send, n),
    in: (client, { id, d }) => {
      if (typeof d === 'string' && d.length <= INPUT_MAX) {
        sessions.get(id)?.write(d);
      }
    },
    size: (client, { id, size }) => sessions.get(id)?.resize(size, client.send),
    rename: (client, { id, name }) => sessions.get(id)?.rename(name),
    close: (client, { id }) => {
      sessions.get(id)?.end();
      sessions.delete(id);
      tell({ t: 'closed', id });
    },
    complete: async (client, { id, line, ask }) => {
      const session = sessions.get(id);
      if (!session || typeof line !== 'string' || line.length > 4000) {
        return;
      }
      const { host } = session.folder();
      let whole = false;
      const asked = session.askShell();
      const own = await ownItems({ line, folder: host?.startsWith('\\\\') ? null : host, kind: session.profile.kind });
      const early = setTimeout(() => {
        if (!whole && own.items.length > 1) {
          client.send({ t: 'completions', id, ask, line, more: true, ...own });
        }
      }, EARLY_MS);
      const shell = await asked;
      whole = true;
      clearTimeout(early);
      client.send({ t: 'completions', id, ask, line, more: false, ...joinItems(own, shellItems(line, shell)) });
    },
    forget: () => {
      history.clear();
      for (const session of sessions.values()) {
        tell(recalled(session));
      }
    },
    set: (client, { change }) => {
      if (client.remote && Object.keys(change ?? {}).some((name) => PC_ONLY.has(name))) {
        client.send({ t: 'error', text: 'This can be changed at your PC only.' });
        return;
      }
      settings.change(change);
      for (const one of clients) {
        one.send(settingsNow(one));
      }
      recheck();
    },
    unpair: (client) => {
      if (client.remote) {
        client.send({ t: 'error', text: 'This can be changed at your PC only.' });
        return;
      }
      pairs.forget();
      recheck();
    },
  };

  const take = async (client, message) => {
    const act = Object.hasOwn(ACTS, message?.t) ? ACTS[message.t] : null;
    if (!act) {
      client.send({ t: 'error', text: 'Unknown request.' });
      return;
    }
    try {
      await act(client, message);
    } catch (error) {
      client.send({ t: 'error', ask: message.ask, text: error.message });
    }
  };
  const join = (client) => {
    clients.add(client);
    return () => {
      clients.delete(client);
      for (const session of sessions.values()) {
        session.leave(client.send);
      }
    };
  };
  const close = () => {
    for (const session of sessions.values()) {
      session.end();
    }
    sessions.clear();
  };
  return { missing: pty === null ? NO_PART : null, take, join, close, count: () => sessions.size };
}
