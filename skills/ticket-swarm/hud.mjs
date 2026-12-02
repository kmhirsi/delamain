#!/usr/bin/env node
// The swarm HUD: a local server and a live page of the swarm runs.
// Usage: node hud.mjs [--port 4471] [--no-open] [--root <dir>]
//   [--shot <out.png> [--view <name>] [--width N] [--theme light|dark]]
import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig, repoRoot } from '../update-gh-board/board.mjs';
import { listSessions } from './hud-plan.mjs';
import { startServer } from './hud-server.mjs';
import { shoot } from './hud-shot.mjs';

export { parseWorktrees } from './hud-git.mjs';
export { startServer } from './hud-server.mjs';

const DEFAULT_PORT = 4471;

const HELP = `hud.mjs: local server and live page for ticket swarm runs
  --port <n>            port to listen on (default: swarm.hudPort or ${DEFAULT_PORT})
  --root <dir>          repository root (default: current git repo)
  --no-open             do not open the HUD URL in a browser
  --shot <out.png>      render a screenshot and exit
  --view <name>         view hash to capture with --shot (e.g. plan)
  --width <n>           viewport width for --shot (default: 1280)
  --theme light|dark    color theme for --shot (default: light)
  -h, --help            show this help`;

/** `swarm.hudPort` of the board config of `root`; the default when there is none. */
function configPort(root) {
  try {
    return loadConfig(root).swarm?.hudPort ?? DEFAULT_PORT;
  } catch {
    return DEFAULT_PORT;
  }
}

/** The page hash of `--view`: `plan` opens the newest saved session of the repo, when there is one. */
function hashOf(view, { root, home }) {
  if (view !== 'plan') {
    return view;
  }
  const [newest] = listSessions({ home, root });
  return newest ? `plan/${newest.id}` : view;
}

function openBrowser(url) {
  const [command, ...args] = { win32: ['cmd', '/c', 'start', '', url], darwin: ['open', url] }[process.platform] ?? [
    'xdg-open',
    url,
  ];
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  child.on('error', () => console.log(`Open ${url} in a browser.`));
  child.unref();
}

async function main(argv) {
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
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  const root = path.resolve(values.root ?? repoRoot());
  // A fixture (a folder with `hud-data.json`) keeps its plan sessions in its own folder.
  const home = existsSync(path.join(root, 'hud-data.json')) ? root : homedir();
  // A screenshot takes a free port, so it runs beside an open HUD.
  const fallback = values.shot ? 0 : configPort(root);
  const server = await startServer({ root, home, port: Number(values.port ?? fallback) });
  console.log(`HUD: ${server.url}`);
  if (values.shot) {
    try {
      await server.loaded();
      // With no view, `/` shows the Map.
      const page = values.view ? `${server.url}v2#${hashOf(values.view, { root, home })}` : server.url;
      await shoot(page, values.shot, { width: Number(values.width), theme: values.theme });
    } finally {
      server.close();
    }
  } else if (!values['no-open']) {
    openBrowser(server.url);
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
