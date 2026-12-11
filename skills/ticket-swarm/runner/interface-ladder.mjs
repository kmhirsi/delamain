// Interface of the Runner: the model and effort ladder and the shape of a pipeline unit.
// No imports of Node: the Web UI page loads it in a browser, as `/runner/interface-ladder.mjs`.
export { EFFORTS, MODELS, STOPPED, tierAt, ladderTier } from './ladder/ladder.mjs';
export { replaced, shaped, without } from './pipeline/pipeline-shape.mjs';
