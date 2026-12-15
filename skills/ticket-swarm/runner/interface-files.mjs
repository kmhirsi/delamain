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
} from './commands/lockrecord.mjs';
export { fileCache } from './run-files/file-cache.mjs';
export { readRuns, staleList } from './worktrees/gc.mjs';
export { leftBehind } from './worktrees/stale.mjs';
export { depsDir, depsHash, linkedDeps, unlinkDeps } from './worktrees/deps.mjs';
export { validateProof, proofDir, readProof } from './demo/proof.mjs';
export { demonstratorOn, setDemonstrator } from './demo/demo-setting.mjs';
export { backupOf, attemptsOf, choiceFile, choiceOf } from './ladder/backup.mjs';
export {
  DEFAULT_PIPELINE,
  loadPipeline,
  PIPELINE_FILE,
  resolvePipeline,
  validatePipeline,
  completed,
  listUnits,
  knownUnits,
} from './pipeline/pipeline.mjs';

/** @typedef {import('./pipeline/pipeline-copy.mjs').Stage} Stage */
/** @typedef {import('./pipeline/pipeline-copy.mjs').WebuiPipeline} WebuiPipeline */
export { DEBUG_ROLES } from './commands/debug.mjs';
export { textDiff, pipelineText } from './pipeline/pipeline-text.mjs';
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
} from './run-files/runlog.mjs';
export { webuiPipeline } from './pipeline/pipeline-copy.mjs';
export { defErrors, isObject } from './pipeline/pipeline-schema.mjs';
export { BUILTIN_PROFILES, unitOf } from './pipeline/pipeline-profiles.mjs';
export { setUnitLine } from './run-files/text.mjs';
export { optimizerRows, readEvents, openStarts } from './optimizer/optimizer-events.mjs';
export { readLanding, landingFile } from './merge/landing.mjs';
export { freshnessOf, readStamp, STAMP_FILE } from './merge/journeys-fresh.mjs';
export { captureRunning, markRunning, runningFile } from './merge/recapture.mjs';
export { autoMergeOn, setAutoMerge } from './commands/automerge.mjs';
export { probeSelectors } from './merge/ui-checks.mjs';
export { demoDir, demoRunning, milestoneName } from './demo/demo.mjs';
export { readState } from './demo/demo-gaps.mjs';
export { mockupLines } from './merge/ui-review.mjs';
/** @typedef {import('./run-files/gitparse.mjs').Worktree} Worktree */
/** @typedef {import('./worktrees/stale.mjs').StaleItem} StaleItem */
/** @typedef {import('./run-files/file-cache.mjs').FileCache} FileCache */
