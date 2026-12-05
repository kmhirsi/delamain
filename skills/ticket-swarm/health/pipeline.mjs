// The health checks of the pipeline file: it is valid, its agent definitions exist, and it is committed.
// Design: `docs/PIPELINE.md`.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { loadPipeline, PIPELINE_FILE, validatePipeline } from '../runner/pipeline.mjs';
import { result, tryExec } from './shared.mjs';

/** The pipeline file is not there: the swarm runs the default pipeline. */
const hasFile = (root) => existsSync(path.join(root, ...PIPELINE_FILE.split('/')));

/** Each wrong field, one per item: `field: message`. */
const describe = (errors) => errors.map((e) => `${e.field}: ${e.message}`).join('; ');

/** The uncommitted changes of the pipeline file in the repo `root`: '' when committed. */
const dirtyOf = (root, exec) => tryExec(exec, 'git', ['-C', root, 'status', '--porcelain', '--', PIPELINE_FILE]);

/** The text of a stage for the list of steps: its id, kind, and who or what runs in it. */
function stepOf(stage, i) {
  const agents = Array.isArray(stage?.agents) ? stage.agents.map((a) => `${a?.role} (${a?.agent})`) : [];
  const commands = Array.isArray(stage?.commands) ? stage.commands : [];
  const who = [...agents, ...commands].join(', ');
  return `${i + 1}. ${stage?.id} [${stage?.kind}]${who ? `: ${who}` : ''}`;
}

/** The steps of the pipeline in use at `root`, one per line, from the file or the default. */
export function pipelineSteps(root) {
  const stages = loadPipeline(root)?.stages;
  if (!Array.isArray(stages)) {
    throw new Error(`${PIPELINE_FILE}: no list of stages`);
  }
  const source = hasFile(root) ? PIPELINE_FILE : 'default pipeline';
  return [`Steps of the ${source}`, '', ...stages.map((stage, i) => stepOf(stage, i))].join('\n');
}

/** Every outcome opens the list of steps. */
const OPEN = { open: PIPELINE_FILE };

function pipelineFile(root, { exec }) {
  if (!hasFile(root)) {
    return result('pass', 'default pipeline', OPEN);
  }
  let pipeline;
  try {
    pipeline = loadPipeline(root);
  } catch (error) {
    return result('fail', error.message, OPEN);
  }
  const errors = validatePipeline(pipeline, root);
  if (errors.length > 0) {
    return result('fail', `${PIPELINE_FILE} is invalid: ${describe(errors)}`, OPEN);
  }
  return dirtyOf(root, exec)
    ? result('warn', `${PIPELINE_FILE} has changes that are not committed`, OPEN)
    : result('pass', `${PIPELINE_FILE} is valid and committed`, OPEN);
}

export const pipelineChecks = [
  { id: 'pipeline-file', group: 'runtime', title: 'Swarm pipeline', blocking: true, run: pipelineFile },
];
