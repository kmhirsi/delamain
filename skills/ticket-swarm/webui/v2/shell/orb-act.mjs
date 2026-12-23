const TOOL_ACTS = [
  [/web|browser|fetch|url/u, 'browsing'],
  [/bash|shell|command|exec/u, 'running'],
  [/grep|glob|search|find|lookup/u, 'searching'],
  [/edit|write|replace|create|patch/u, 'writing'],
  [/^(?:task|agent)$|subagent/u, 'delegating'],
  [/read|view|list|^ls$|skill/u, 'reading'],
];
const TESTS =
  /\b(?:tests?|vitest|jest|pytest|playwright|checks|(?:run|npm|make) check|lint|oxlint|eslint|prettier|tsc)\b/iu;
const TOOL_LINE = /^(?<name>[A-Z][a-z]+(?:[A-Z][a-z]+)*|mcp__\w+|[a-z]+(?:_[a-z]+)+)(?: (?<target>.*))?$/su;
const ORCH_TOOLS =
  /^(?:Bash|PowerShell|Read|Grep|Glob|Edit|MultiEdit|Write|WebFetch|WebSearch|Task|Agent|Skill|ToolSearch)$|_/u;

export function toolAct({ name, target = '' } = {}) {
  const tool = String(name ?? '').toLowerCase();
  if (!tool) {
    return 'reasoning';
  }
  const act = TOOL_ACTS.find(([words]) => words.test(tool))?.[1];
  return act === 'running' && TESTS.test(target) ? 'testing' : (act ?? 'running');
}

export function agentAct({ tool, lockWait, state } = {}, { paused = false } = {}) {
  if (paused || state === 'paused') {
    return 'paused';
  }
  return lockWait || state === 'lock' ? 'waiting' : toolAct(typeof tool === 'string' ? { name: tool } : (tool ?? {}));
}

export const agentLook = (agent, options) => ({
  act: agentAct(agent, options),
  ahead: Number.isInteger(agent?.lockWait?.ahead) ? agent.lockWait.ahead : null,
});

export function orchAct({ state, question, lastAction } = {}) {
  if (state !== 'turn') {
    return 'idle';
  }
  if (question) {
    return 'asking';
  }
  const { name, target } = TOOL_LINE.exec(lastAction ?? '')?.groups ?? {};
  return ORCH_TOOLS.test(name ?? '') ? toolAct({ name, target }) : 'reasoning';
}

export function gateLook({ mode, pct, ahead } = {}) {
  const none = { progress: null, rough: false, ahead: null };
  if (mode === 'pass' || mode === 'fail') {
    return { ...none, act: mode === 'pass' ? 'done' : 'failed' };
  }
  if (mode === 'waiting') {
    return { ...none, act: 'waiting', ahead: Number.isInteger(ahead) ? ahead : null };
  }
  const known = mode === 'count' || mode === 'estimate';
  const share = Math.max(0, Math.min(100, Number(pct) || 0)) / 100;
  return { ...none, act: 'testing', progress: known ? share : null, rough: mode === 'estimate' };
}
