// The command `restart <key>`: start the runner of a dead run again.
import { spawn } from 'node:child_process';
import { closeSync, openSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SELF } from './agents.mjs';
import { readJson, readText, runKeys, runnerLive } from './webui/webui-files.mjs';
import { logLines, rerunArgv } from './webui/webui-log.mjs';
import { heartbeat } from './stream.mjs';

/** Run `swarm.mjs <argv>` in `root`, detached, with its output appended to `file`. Returns its pid. */
function launch(root, argv, file) {
  const out = openSync(file, 'a');
  try {
    const options = { cwd: root, detached: true, stdio: ['ignore', out, out], windowsHide: true };
    const child = spawn(process.execPath, [SELF, ...argv], options);
    child.on('error', (error) => console.error(error.message));
    if (!child.pid) {
      throw new Error('restart: the runner did not start');
    }
    child.unref();
    return child.pid;
  } finally {
    closeSync(out);
  }
}

/**
 * Start the runner of run `key` again with its rerun command. It outlives this process, and its output goes to
 * `<key>.out`. Its first heartbeat is written here, so a second restart finds it live.
 */
export function restart(cfg, [key]) {
  const dir = path.join(cfg.root, '.claude', 'swarm');
  const file = (ext) => path.join(dir, `${key}.${ext}`);
  const state = readJson(file('json'));
  const lines = logLines(readText(file('log')));
  const argv = runKeys(dir).includes(key) ? rerunArgv(key, state?.base, lines) : null;
  if (!argv) {
    throw new Error('restart needs the key of a run, like: restart p115');
  }
  const alive = file('alive');
  if (runnerLive(readJson(alive))) {
    throw new Error(`${key}: its runner is live`);
  }
  const pid = launch(cfg.root, argv, file('out'));
  const command = argv.join(' ');
  const beat = heartbeat(pid, new Date(), command);
  writeFileSync(alive, JSON.stringify(beat));
  console.log(`${key}: runner started (pid ${pid}): swarm.mjs ${command}`);
}
