import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sh } from '../runner/run-files/proc.mjs';
import { pathToFileURL } from 'node:url';
import { addMachine, patchMachine, repoKey } from '../runner/machines/store.mjs';

const HIDDEN_ONLY = pathToFileURL(path.join(import.meta.dirname, 'hidden-only.mjs')).href;
const WORKER = path.join(import.meta.dirname, '..', 'runner', 'machines', 'worker', 'worker.mjs');

export function machinesFixture(t, swarm = {}, { files = {}, mise } = {}) {
  const base = mkdtempSync(path.join(tmpdir(), 'machines-test-'));
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }));
  const root = path.join(base, 'repo');
  const home = path.join(base, 'home');
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  mkdirSync(home);
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=none', ...args], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
    }).trim();
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ swarm }));
  writeFileSync(path.join(root, '.gitignore'), '.claude/\n');
  writeFileSync(path.join(root, 'say.mjs'), "console.log('first');\n");
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'start');
  const at = (id) => path.join(base, `work-${id}`);
  const code = path.join(base, 'worker.mjs');
  cpSync(WORKER, code);
  const dead = new Set();
  const calls = [];
  const dial = (machine) => {
    const env = { ...process.env, DELAMAIN_WORK: at(machine.id), DELAMAIN_LEASE_MS: '4000', NODE_OPTIONS: `--import=${HIDDEN_ONLY}`,
      ...(mise && { DELAMAIN_MISE: JSON.stringify(mise(base)) }),
    };
    return {
      async call(args, input) {
        calls.push([machine.id, args[0]]);
        if (dead.has(machine.id)) {
          throw new Error('It does not answer.');
        }
        const r = await sh(process.execPath, [code, ...args], { input, env });
        if (r.code !== 0) {
          throw new Error(r.err);
        }
        return r.out.trim();
      },
      follow: (args) =>
        spawn(process.execPath, [code, ...args], { env, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true }),
      push: (repo) => ({ url: path.join(at(machine.id), 'repos', `${repo}.git`), env: {} }),
    };
  };
  const repo = repoKey(root);
  const join = (name, { gateMs = 1000, gates = 1, quick = 1, cmd = 'npm test' } = {}) => {
    const machine = addMachine({ name, host: `${name}.test` }, home);
    return patchMachine(
      machine.id,
      () => ({ cpus: 8, hostKey: 'k', repos: { [repo]: { ok: true, cmd, gateMs, gates, quick } } }),
      home,
    );
  };
  return { base, root, home, git, dial, dead, calls, repo, join, at };
}

export const silentRecord = () => ({ role: 'coder', wait() {}, endWait() {}, taken() {}, released() {} });
