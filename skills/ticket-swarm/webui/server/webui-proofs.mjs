// The proofs of the demos for the Web UI: the list of a parent, one file of a proof folder, and the start of a
// demo. The records are those of `../../runner/demo/proof.mjs`.
import { spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { demoDir, demoRunning, milestoneName } from '../../runner/demo/demo.mjs';
import { readState } from '../../runner/demo/demo-gaps.mjs';
import { listFiles, readJson } from '../../runner/index.mjs';
import { hiddenSpawn } from '../../runner/run-files/hidden.mjs';
import { proofDir, readProof, validateProof } from '../../runner/demo/proof.mjs';

const SWARM = path.resolve(import.meta.dirname, '../../swarm.mjs');
const FOLDER = /^(?<milestone>pr|human-\d+)-(?<attempt>\d+)$/u;
/** The path of a file below the proofs folder: `p<n>/<milestone>-<k>/<file>`. */
const FILE = /^p\d+\/(?:pr|human-\d+)-\d+\/[^/\\:\0]+$/u;
const TYPES = {
  '.png': 'image/png',
  '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

const proofsDir = (root) => path.join(root, '.claude', 'swarm', 'proofs');

const markerOf = (root, parent, milestone) => readJson(path.join(demoDir(root, parent, milestone), 'demo.json'));

/**
 * @typedef {{ milestone: string, attempt: number, running: boolean, verdict: string | null, reason: string | null,
 *   head: string | null, base: string | null, startedAt: string | null, endedAt: string | null, scenarios: number,
 *   gaps: number, tickets?: number[] }} ProofSummary
 */

/** @returns {ProofSummary} */
const summary = ({ milestone, attempt }, proof, running) => ({
  milestone,
  attempt,
  running,
  verdict: proof.verdict ?? null,
  reason: proof.reason ?? null,
  head: proof.head ?? null,
  base: proof.base ?? null,
  startedAt: proof.startedAt ?? null,
  endedAt: proof.endedAt ?? null,
  scenarios: proof.scenarios?.length ?? 0,
  gaps: proof.gaps?.length ?? 0,
});

/** The attempts of the proofs folder and of the demos that run now, each `{ milestone, attempt }`. */
function attemptsOf(root, parent) {
  const found = new Map();
  for (const name of listFiles(path.join(proofsDir(root), `p${parent}`))) {
    const at = FOLDER.exec(name)?.groups;
    if (at) {
      found.set(name, { milestone: at.milestone, attempt: Number(at.attempt) });
    }
  }
  for (const name of listFiles(path.join(root, '.tmp-demo'))) {
    const milestone = new RegExp(`^p${parent}-(?<milestone>pr|human-\\d+)$`, 'u').exec(name)?.groups.milestone;
    const marker = milestone ? markerOf(root, parent, milestone) : null;
    if (demoRunning(marker)) {
      found.set(`${milestone}-${marker.attempt}`, { milestone, attempt: marker.attempt });
    }
  }
  return [...found.values()];
}

/**
 * `item` with `tickets`, the gap tickets in the order of its gaps, when this attempt is the one that opened them.
 * @returns {ProofSummary}
 */
function withTickets(item, state) {
  const { loops = [], gaps = [] } = state.milestones?.[item.milestone] ?? {};
  const opened = gaps.length > 0 && gaps.length === item.gaps && Math.max(...loops) === item.attempt;
  return opened ? { ...item, tickets: gaps } : item;
}

/**
 * The proofs of parent `parent` by milestone, the newest attempt first. A demo that runs is `running` and has no
 * verdict yet. A folder with no valid record and no running demo is left out.
 * @returns {Record<string, ProofSummary[]>}
 */
export function listProofs(root, parent) {
  const n = Number(parent);
  /** @type {Record<string, ProofSummary[]>} */
  const out = {};
  const state = readState(root, n);
  for (const at of attemptsOf(root, n).toSorted((a, b) => b.attempt - a.attempt)) {
    const marker = markerOf(root, n, at.milestone);
    const running = demoRunning(marker) && marker.attempt === at.attempt;
    const proof = running ? marker : readProof(proofDir(root, n, at.milestone, at.attempt));
    if (running || (proof && validateProof(proof).length === 0)) {
      (out[at.milestone] ??= []).push(withTickets(summary(at, proof, running), state));
    }
  }
  return out;
}

/**
 * The file `rel` (`p<n>/<milestone>-<k>/<file>`, as in the URL) of a proof folder with its content type; null for
 * another type, no such file, or a path that leaves the proofs folder.
 * @returns {{ path: string, type: string } | null}
 */
export function proofFile(root, rel) {
  try {
    const name = decodeURIComponent(rel);
    const type = TYPES[path.extname(name).toLowerCase()];
    if (!type || !FILE.test(name)) {
      return null;
    }
    const file = path.join(proofsDir(root), name);
    // A link in a proof folder must not lead out of it.
    const inside = realpathSync(file).startsWith(`${realpathSync(proofsDir(root))}${path.sep}`);
    return inside && statSync(file).isFile() ? { path: file, type } : null;
  } catch {
    return null;
  }
}

/** The head commit of `parent/<n>`; null when Git cannot tell. */
function headOf(root, parent) {
  const git = spawnSync('git', ['-C', root, 'rev-parse', '--verify', '--quiet', `parent/${parent}^{commit}`], {
    encoding: 'utf8',
    windowsHide: true,
  });
  return git.status === 0 ? git.stdout.trim() : null;
}

/** The demos this server started whose process has not ended, with their head: their marker may not be there yet. */
const started = new Map();

const refusal = (status, message) => Object.assign(new Error(message), { status });

/** `human-<n>` or `pr` of `at`; a refusal for another value or a bad parent. */
function milestoneOf(parent, at) {
  if (!Number.isInteger(parent) || parent <= 0) {
    throw refusal(400, 'Send the number of a parent.');
  }
  try {
    return milestoneName(at);
  } catch (error) {
    throw refusal(400, error.message);
  }
}

/**
 * Start `swarm.mjs demo` detached; its output goes to `.claude/swarm/p<n>.demo.out`. Throws with status 409 while
 * a demo of this milestone runs for the same head.
 * @returns {{ parent: number, milestone: string }}
 */
export function startDemo(root, parent, at, spawn = hiddenSpawn) {
  const n = Number(parent);
  const milestone = milestoneOf(n, at);
  const head = headOf(root, n);
  const key = `${path.resolve(root)}|${n}|${milestone}`;
  const marker = markerOf(root, n, milestone);
  const marked = demoRunning(marker) && (head === null || marker.head === head);
  if (marked || (started.has(key) && started.get(key) === head)) {
    throw refusal(409, `A demo of #${n} (${milestone}) runs for this head.`);
  }
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  const out = openSync(path.join(dir, `p${n}.demo.out`), 'a');
  try {
    const argv = [SWARM, 'demo', String(n), '--at', milestone.replace('-', ':')];
    const options = { cwd: root, detached: true, stdio: ['ignore', out, out], windowsHide: true };
    const child = spawn(process.execPath, argv, options);
    started.set(key, head);
    const ended = () => started.delete(key);
    child.on?.('exit', ended);
    child.on?.('error', ended);
    child.unref?.();
  } finally {
    closeSync(out);
  }
  return { parent: n, milestone };
}
