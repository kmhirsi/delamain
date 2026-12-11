// The health checks of the pipeline file: it is valid, its agent definitions exist, and it is committed.
// Design: `docs/PIPELINE.md`.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { agentFile } from '../../agent-streams/agent-files/agent-files.mjs';
import { loadPipeline, PIPELINE_FILE, resolvePipeline, validatePipeline } from '../../runner/pipeline/pipeline.mjs';
import { configOf, result, tryExec } from '../registry/shared.mjs';
import { uiCheckRow } from '../ui-check/ui-check.mjs';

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

const UI_REVIEWER = 'swarm-ui-reviewer';

/** The agents that a pipeline names: those of its stages, and the resolver of each merge stage. */
function namedAgents(pipeline) {
  const stages = Array.isArray(pipeline?.stages) ? pipeline.stages : [];
  const names = stages.flatMap((s) => {
    const agents = Array.isArray(s?.agents) ? s.agents.map((a) => a?.agent) : [];
    return s?.kind === 'merge' ? agents.concat([s.resolver]) : agents;
  });
  return names.filter((name) => typeof name === 'string');
}

/** The pipeline file at `root`, loaded; null when there is no file or it does not load. */
function fileOf(root) {
  if (!hasFile(root)) {
    return null;
  }
  try {
    return loadPipeline(root);
  } catch {
    return null;
  }
}

/** The names of the units of the pipeline file: its `profiles`. */
const unitsOf = (pipeline) => Object.keys(pipeline?.profiles ?? {});

/** The pipeline of unit `name`, with its changes. Throws when the unit does not resolve. */
function resolvedUnit(pipeline, name) {
  const resolved = resolvePipeline(pipeline, { body: `Unit: ${name}` });
  if (resolved.unknownUnit !== undefined) {
    throw new Error(`no unit "${name}"`);
  }
  return resolved;
}

/** A unit resolves, and each agent it names has a definition in `.claude/agents/`. */
function unitRow(root, name) {
  const pipeline = fileOf(root);
  if (!pipeline) {
    return result('skip', `no ${PIPELINE_FILE} to resolve the unit "${name}" in`, OPEN);
  }
  let resolved;
  try {
    resolved = resolvedUnit(pipeline, name);
  } catch (error) {
    return result('fail', `unit "${name}" does not resolve: ${error.message}`, OPEN);
  }
  const missing = [...new Set(namedAgents(resolved).filter((agent) => !agentFile(root, agent)))];
  if (missing.length > 0) {
    const lines = missing.map(
      (agent) => `unit "${name}" names ${agent}: no agent definition .claude/agents/${agent}.md`,
    );
    return result('fail', lines.join('; '), OPEN);
  }
  return result('pass', `unit "${name}" resolves, and its agents have definitions`, OPEN);
}

/** Warns when the base pipeline or a unit names `swarm-ui-reviewer` and `board.json` has no `swarm.shot`. */
function shotRow(root, pipeline) {
  const resolved = unitsOf(pipeline).flatMap((name) => {
    try {
      return [resolvedUnit(pipeline, name)];
    } catch {
      return [];
    }
  });
  const usesUi = [pipeline, ...resolved].some((p) => namedAgents(p).includes(UI_REVIEWER));
  if (!usesUi) {
    return result('pass', `no unit names ${UI_REVIEWER}`);
  }
  if (configOf(root)?.swarm?.shot) {
    return result('pass', `${UI_REVIEWER} is used, and board.json has swarm.shot`);
  }
  return result('warn', `${UI_REVIEWER} is used, and board.json has no swarm.shot`, { open: 'docs/agents/board.json' });
}

/**
 * The checks of the pipeline in the repo of `ctx` (`{ root, exec }`): the file, then a row per unit of the file and
 * the screenshot row. Without a root, or with no file that loads, only the file check.
 */
export function pipelineChecks(ctx = {}) {
  const file = { id: 'pipeline-file', group: 'runtime', title: 'Swarm pipeline', blocking: true, run: pipelineFile };
  const uiCheck = {
    id: 'ui-check',
    group: 'runtime',
    title: 'Swarm UI check',
    blocking: false,
    run: (root) => uiCheckRow(root),
  };
  const pipeline = ctx.root ? fileOf(ctx.root) : null;
  if (!pipeline) {
    return [file, uiCheck];
  }
  const units = unitsOf(pipeline).map((name) => ({
    id: `pipeline-unit-${name}`,
    group: 'runtime',
    title: `Swarm unit ${name}`,
    blocking: true,
    run: (root) => unitRow(root, name),
  }));
  const shot = {
    id: 'pipeline-shot',
    group: 'runtime',
    title: 'Swarm screenshots',
    blocking: false,
    run: (root) => shotRow(root, fileOf(root) ?? pipeline),
  };
  return [file, ...units, shot, uiCheck];
}
