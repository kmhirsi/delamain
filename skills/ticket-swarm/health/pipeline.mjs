// The health checks of the pipeline file: it is valid, its agent definitions exist, and it is committed.
// Design: `docs/swarm-hud/PIPELINE.md`.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { loadPipeline, PIPELINE_FILE, validatePipeline } from '../pipeline.mjs';
import { result, tryExec } from './shared.mjs';

/** The pipeline file is not there: the swarm runs the default pipeline. */
const hasFile = (root) => existsSync(path.join(root, ...PIPELINE_FILE.split('/')));

/** Each wrong field, one per item: `field: message`. */
const describe = (errors) => errors.map((e) => `${e.field}: ${e.message}`).join('; ');

/** The uncommitted changes of the pipeline file in the repo `root`: '' when committed. */
const dirtyOf = (root, exec) => tryExec(exec, 'git', ['-C', root, 'status', '--porcelain', '--', PIPELINE_FILE]);

function pipelineFile(root, { exec }) {
  if (!hasFile(root)) {
    return result('pass', 'default');
  }
  let pipeline;
  try {
    pipeline = loadPipeline(root);
  } catch (error) {
    return result('fail', error.message);
  }
  const errors = validatePipeline(pipeline, root);
  if (errors.length > 0) {
    return result('fail', `${PIPELINE_FILE} is invalid: ${describe(errors)}`);
  }
  return dirtyOf(root, exec)
    ? result('warn', `${PIPELINE_FILE} has changes that are not committed`)
    : result('pass', `${PIPELINE_FILE} is valid and committed`);
}

export const pipelineChecks = [
  { id: 'pipeline-file', group: 'pipeline', title: 'Pipeline file', blocking: true, run: pipelineFile },
];
