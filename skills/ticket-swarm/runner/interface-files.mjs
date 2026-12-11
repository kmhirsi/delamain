// Interface of the Runner: its run files and state, and the pipeline file. Other parts import these names from here, not from the files.
export {
  readJson,
  writeAtomic,
  readLines,
  processAlive,
  readText,
  changedMs,
  listFiles,
  runKeys,
  runnerLive,
  unfinished,
  realDir,
} from './files.mjs';
export {
  commonDir,
  MAX_SLOTS,
  lockWaits,
  waitsAhead,
  lockLines,
  agentLockWaits,
  lockHolds,
  testSlots,
  waitTotals,
} from './lockrecord.mjs';
export { fileCache } from './file-cache.mjs';
export { readRuns, staleList } from './gc.mjs';
export { leftBehind } from './stale.mjs';
export { depsDir, depsHash, linkedDeps, unlinkDeps } from './deps.mjs';
export { validateProof, proofDir, readProof } from './proof.mjs';
export { demonstratorOn, setDemonstrator } from './demo-setting.mjs';
export { backupOf, attemptsOf, choiceFile, choiceOf } from './backup.mjs';
export {
  DEFAULT_PIPELINE,
  loadPipeline,
  PIPELINE_FILE,
  resolvePipeline,
  validatePipeline,
  completed,
  listUnits,
  knownUnits,
} from './pipeline.mjs';

/** @typedef {import('./pipeline-copy.mjs').Stage} Stage */
/** @typedef {import('./pipeline-copy.mjs').WebuiPipeline} WebuiPipeline */
export { DEBUG_ROLES } from './debug.mjs';
export { textDiff, pipelineText } from './pipeline-text.mjs';
export {
  slotCount,
  holdId,
  logLines,
  ticketAlerts,
  loggedTier,
  events,
  alertId,
  failures,
  rerunCommand,
  startedAt,
  unfinished as unfinishedLog,
} from './runlog.mjs';
export { webuiPipeline } from './pipeline-copy.mjs';
export { defErrors, isObject } from './pipeline-schema.mjs';
export { BUILTIN_PROFILES, unitOf } from './pipeline-profiles.mjs';
export { setUnitLine } from './text.mjs';
export { optimizerRows, readEvents, openStarts } from './optimizer-events.mjs';
export { readLanding, landingFile } from './landing.mjs';
export { autoMergeOn, setAutoMerge } from './automerge.mjs';
export { probeSelectors } from './ui-checks.mjs';
export { demoDir, demoRunning, milestoneName } from './demo.mjs';
export { readState } from './demo-gaps.mjs';
export { mockupLines } from './ui-review.mjs';
/** @typedef {import('./gitparse.mjs').Worktree} Worktree */
/** @typedef {import('./stale.mjs').StaleItem} StaleItem */
/** @typedef {import('./file-cache.mjs').FileCache} FileCache */
