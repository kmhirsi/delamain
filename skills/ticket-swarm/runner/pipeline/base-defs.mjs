// The definitions a run's base branch adds: its agents and its pipeline units. A run reads its definitions from the
// main checkout; a sibling ticket that lands a new agent or unit on the base would else stay unseen until merge.
// Each base head gets a snapshot dir `.claude/swarm/defs/<head>/` with `agents/*.md` and the pipeline file.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PIPELINE_FILE, completed, pipelinePath, validatePipeline } from './pipeline.mjs';
import { git } from '../run-files/proc.mjs';

const lines = (text) => text.split(/\r?\n/u).filter(Boolean);

/** The commit at the tip of `base`, or null when it does not resolve. */
export function baseHead(root, base) {
  try {
    return git(root, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`).trim() || null;
  } catch {
    return null;
  }
}

/** The snapshot dir of the definitions at commit `head`, made once; a dir is never changed after it is made. */
export function snapshotDefs(root, dir, head) {
  const out = path.join(dir, 'defs', head);
  if (existsSync(out)) {
    return out;
  }
  const tmp = `${out}.${process.pid}.tmp`;
  rmSync(tmp, { recursive: true, force: true });
  const files = lines(git(root, 'ls-tree', '-r', '--name-only', head, '--', 'agents/', PIPELINE_FILE));
  for (const f of files.filter((x) => x === PIPELINE_FILE || /^agents\/[^/]+\.md$/u.test(x))) {
    mkdirSync(path.join(tmp, path.dirname(f)), { recursive: true });
    writeFileSync(path.join(tmp, f), `${git(root, 'show', `${head}:${f}`)}\n`);
  }
  mkdirSync(tmp, { recursive: true });
  try {
    renameSync(tmp, out);
  } catch (error) {
    // Another runner made it first: the same commit gives the same files.
    rmSync(tmp, { recursive: true, force: true });
    if (!existsSync(out)) {
      throw error;
    }
  }
  return out;
}

/**
 * The run's pipeline copy `copy` with the units (profiles) the base's file adds: only names the copy lacks, so a unit
 * of the copy never changes. `roots` find the agents. Returns `{ pipeline, added, errors }`; on errors nothing is added.
 */
export function withBaseUnits(copy, baseFile, roots) {
  const fresh = Object.entries(baseFile?.profiles ?? {}).filter(([name]) => !Object.hasOwn(copy.profiles ?? {}, name));
  if (fresh.length === 0) {
    return { pipeline: copy, added: [], errors: [] };
  }
  const pipeline = { ...copy, profiles: { ...copy.profiles, ...Object.fromEntries(fresh) } };
  const errors = validatePipeline(pipeline, roots);
  return errors.length > 0
    ? { pipeline: copy, added: [], errors }
    : { pipeline, added: fresh.map(([name]) => name), errors };
}

/** The pipeline file of the snapshot `snap`, completed with `sw`; null with none. Throws on bad JSON. */
export function snapshotPipeline(snap, sw) {
  const file = pipelinePath(snap);
  if (!existsSync(file)) {
    return null;
  }
  return completed(JSON.parse(readFileSync(file, 'utf8')), sw);
}

/**
 * Bring run `state` up to the head of its base: snapshot the base's definitions and add the units its pipeline file
 * adds to the run's copy. Units already in the copy and the pipeline of a started ticket never change. A state with
 * no copy runs the default pipeline and gets no units. Returns the lines for the run log; none when the head is known.
 */
export function followBase(state, { root, dir, sw }) {
  const head = state.base ? baseHead(root, state.base) : null;
  if (!head || head === state.defsHead) {
    return [];
  }
  const snap = snapshotDefs(root, dir, head);
  state.defsHead = head;
  if (!state.pipeline) {
    return [];
  }
  let file;
  try {
    file = snapshotPipeline(snap, sw);
  } catch (error) {
    return [`pipeline: ${PIPELINE_FILE} of ${state.base} not read: ${error.message}`];
  }
  const { pipeline, added, errors } = withBaseUnits(state.pipeline, file, [root, snap]);
  state.pipeline = pipeline;
  if (errors.length > 0) {
    const why = errors.map((e) => `${e.field}: ${e.message}`).join('; ');
    return [`pipeline: no unit of ${state.base} added: ${why}`];
  }
  return added.map((unit) => `pipeline: unit ${unit} from ${state.base}`);
}

/** Where run `state` finds its agents: the main checkout, then the snapshot of its base's definitions. */
export function agentRootsOf(state, { root, dir }) {
  return state?.defsHead ? [root, snapshotDefs(root, dir, state.defsHead)] : root;
}
