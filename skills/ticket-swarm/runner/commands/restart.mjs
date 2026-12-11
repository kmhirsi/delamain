// The command `restart <key>`: start the runner of a dead run again.
import { closeSync, openSync } from 'node:fs';
import path from 'node:path';
import { SELF } from '../loop/agents.mjs';
import { aliveHeld, readJson, readText, runKeys, writeAtomic } from '../files.mjs';
import { hiddenSpawn } from '../run-files/hidden.mjs';
import { logLines, rerunArgv } from '../run-files/runlog.mjs';
import { heartbeat } from '../../agent-streams/stream/stream.mjs';

/** Run `swarm.mjs <argv>` in `root`, detached, with its output appended to `file`. Returns its pid. */
function launch(root, argv, file) {
  const out = openSync(file, 'a');
  try {
    const options = { cwd: root, detached: true, stdio: ['ignore', out, out], windowsHide: true };
    const child = hiddenSpawn(process.execPath, [SELF, ...argv], options);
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
  if (aliveHeld(alive)) {
    throw new Error(`${key}: its runner is live`);
  }
  const pid = launch(cfg.root, argv, file('out'));
  const command = argv.join(' ');
  const beat = heartbeat(pid, new Date(), command);
  writeAtomic(alive, JSON.stringify(beat));
  console.log(`${key}: runner started (pid ${pid}): swarm.mjs ${command}`);
}
