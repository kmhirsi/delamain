import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { renameRetry } from '../files.mjs';
import { PIPELINE_FILE, completed, pipelinePath, validatePipeline } from './pipeline.mjs';
import { git } from '../run-files/proc.mjs';

const lines = (text) => text.split(/\r?\n/u).filter(Boolean);

export function baseHead(root, base) {
  try {
    return git(root, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`).trim() || null;
  } catch {
    return null;
  }
}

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
    renameRetry(tmp, out);
  } catch (error) {
    rmSync(tmp, { recursive: true, force: true });
    if (!existsSync(out)) {
      throw error;
    }
  }
  return out;
}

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

export function snapshotPipeline(snap, sw) {
  const file = pipelinePath(snap);
  if (!existsSync(file)) {
    return null;
  }
  return completed(JSON.parse(readFileSync(file, 'utf8')), sw);
}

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

export function agentRootsOf(state, { root, dir }) {
  return state?.defsHead ? [root, snapshotDefs(root, dir, state.defsHead)] : root;
}
