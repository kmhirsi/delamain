#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig, repoRoot } from '../update-gh-board/board.mjs';
import { noteRepo } from './webui/home/webui-repos.mjs';
import { listSessions } from './webui/plan/webui-plan.mjs';
import { remoteControl } from './webui/server/webui-remote.mjs';
import { startServer } from './webui/server/webui-server.mjs';
import { shoot } from './webui/server/webui-shot.mjs';
import { findTailscale, remoteAllowed, runWith } from './webui/server/webui-tailscale.mjs';

export { parseWorktrees } from './webui/model/webui-git.mjs';
export { startServer } from './webui/server/webui-server.mjs';

const DEFAULT_PORT = 4471;

const HELP = `webui.mjs: local server and live page for ticket swarm runs
  --port <n>            port to listen on (default: swarm.webuiPort or ${DEFAULT_PORT})
  --root <dir>          repository root (default: current git repo)
  --no-open             do not open the Web UI URL in a browser
  --shot <out.png|dir>  render a screenshot and exit; a folder gets <view>-<width>-<theme>.png
  --view <name>         view hash to capture with --shot (e.g. plan); ui-check/<n> is the UI check tab of ticket <n>
  --width <n>           viewport width for --shot (default: 1280)
  --theme light|dark    color theme for --shot (default: light)
  --probe <file>        with --shot: measure the selectors of <file>; writes probe.json beside the image
  -h, --help            show this help`;

function configPort(root) {
  try {
    return loadConfig(root).swarm?.webuiPort ?? DEFAULT_PORT;
  } catch {
    return DEFAULT_PORT;
  }
}

function hashOf(view, { root, home }) {
  if (view !== 'plan') {
    return view;
  }
  const [newest] = listSessions({ home, root });
  return newest ? `plan/${newest.id}` : view;
}

function pageOf(view, { url, root, home }) {
  const ticket = /^ui-check\/(?<n>[1-9]\d*)$/u.exec(view ?? '')?.groups.n;
  if (ticket) {
    return `${url}v2/views/inspector/ui-check-shot.html?n=${ticket}`;
  }
  return view ? `${url}v2#${hashOf(view, { root, home })}` : url;
}

function shotFile(out, { view, width, theme }) {
  if (/\.(?:png|jpe?g)$/iu.test(out)) {
    return out;
  }
  return path.join(out, `${(view ?? 'home').replaceAll(/[^\w-]+/gu, '-')}-${width}-${theme}.png`);
}

function openBrowser(url) {
  const [command, ...args] = { win32: ['cmd', '/c', 'start', '', url], darwin: ['open', url] }[process.platform] ?? [
    'xdg-open',
    url,
  ];
  const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true });
  child.on('error', () => console.log(`Open ${url} in a browser.`));
  child.unref();
}

const tailscaleHere = () => {
  const bin = findTailscale();
  return bin ? runWith(bin) : undefined;
};

function remoteOf({ root, home, url }) {
  const port = () => Number(new URL(url()).port);
  return remoteControl({ home, root, port, find: tailscaleHere, spawn });
}

export async function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      help: { type: 'boolean', short: 'h' },
      port: { type: 'string' },
      root: { type: 'string' },
      'no-open': { type: 'boolean' },
      shot: { type: 'string' },
      view: { type: 'string' },
      width: { type: 'string', default: '1280' },
      theme: { type: 'string', default: 'light' },
      probe: { type: 'string' },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  const root = path.resolve(values.root ?? repoRoot());
  const home = existsSync(path.join(root, 'webui-data.json')) ? root : homedir();
  const fallback = values.shot ? 0 : configPort(root);
  const quit = values.shot
    ? undefined
    : () => {
        void server.close().then(() => process.exit(0));
      };
  const local = values.shot || home === root || !remoteAllowed();
  const remote = local ? undefined : remoteOf({ root, home, url: () => server.url });
  const server = await startServer({ root, home, port: Number(values.port ?? fallback), quit, remote });
  console.log(`Delamain Web UI: ${server.url}`);
  if (values.shot) {
    try {
      await server.loaded();
      const page = pageOf(values.view, { url: server.url, root, home });
      await shoot(page, shotFile(values.shot, values), {
        width: Number(values.width),
        theme: values.theme,
        probe: values.probe,
      });
    } finally {
      server.close();
    }
    return;
  }
  endOnSignal(server);
  if (home !== root) {
    noteRepo({ home, root, port: Number(new URL(server.url).port) });
  }
  if (!values['no-open']) {
    openBrowser(server.url);
  }
}

export function endOnSignal(server, { on = process, exit = (code) => process.exit(code) } = {}) {
  let ending = false;
  const end = () => {
    if (ending) {
      exit(130);
      return;
    }
    ending = true;
    void server.close().then(
      () => exit(0),
      () => exit(1),
    );
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    on.on(signal, end);
  }
}

function isMain() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return realpathSync(import.meta.filename) === realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isMain()) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(String(error.message ?? error));
    process.exit(1);
  }
}
