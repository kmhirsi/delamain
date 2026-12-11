// "Models reachable", one per Provider: a cheap agent run on the model of each ladder tier must give a result. It
// runs only on demand.
import { getProvider, listProviders } from '../../providers/index.mjs';
import { cheapRun as probeRun } from '../context/probe.mjs';
import { providerSet } from './runtime.mjs';
import { configOf, result } from '../registry/shared.mjs';

const HEAD = { id: 'model-check', group: 'runtime', blocking: false };
const TITLE = 'Models reachable';
/** The end of the output of a run with no result that the detail holds. */
const TAIL = 400;
const SCHEMA = {
  type: 'object',
  properties: { status: { type: 'string', enum: ['pass', 'fail'] } },
  required: ['status'],
};
const PROMPT = 'Use no tool. Answer with exactly this JSON: {"status":"pass"}';

const notRun = () => result('skip', 'not run yet');

/** Nothing is due: the check runs on demand only. */
const tick = () => {
  // No work on a tick.
};

/** A tier passes when the stream has a result with no error, whatever the agent says. */
function judge({ run, stream, verdict }) {
  if (stream.result && !stream.isError) {
    return { ...verdict, status: 'pass', detail: '' };
  }
  const tail = `${run.out ?? ''}${run.err ?? ''}`.trim().slice(-TAIL);
  const timedOut = run.timedOut ? 'the run timed out' : '';
  return { ...verdict, status: 'fail', detail: stream.resultText || tail || timedOut || 'the run gave no result' };
}

/** One run per ladder tier of `adapter`; the outcome lists each failed tier with its model ID. */
async function probeTiers(root, adapter, cheapRun) {
  const cfg = configOf(root);
  const failed = [];
  for await (const tier of adapter.models) {
    let model = tier;
    try {
      model = adapter.mapModel(tier, cfg);
      // One run at a time: each writes the shared verdict cache.
      const verdict = await cheapRun({
        root,
        provider: adapter,
        prompt: PROMPT,
        schema: SCHEMA,
        judge,
        model: tier,
        fresh: true,
        kind: HEAD.id,
        id: `${adapter.id}:${tier}`,
        hash: model,
      });
      if (verdict.status !== 'pass') {
        failed.push(`${tier} (${model}): ${verdict.detail || 'the run failed'}`);
      }
    } catch (error) {
      failed.push(`${tier} (${model}): ${error.message}`);
    }
  }
  return failed.length > 0
    ? result('fail', failed.join('; '))
    : result('pass', `${adapter.models.join(', ')} answered`);
}

/**
 * The model checks. `tick` does nothing: the check never runs on its own. `run` checks each ladder tier of one
 * Provider now. `checks` holds one row per Provider.
 * @param {string} root
 * @param {{ cheapRun?: typeof probeRun }} [deps]
 */
export function modelCheck(root, { cheapRun = probeRun } = {}) {
  /** @type {Map<string, { running?: boolean, outcome: object }>} */
  const states = new Map();
  const run = async (id) => {
    if (!listProviders().includes(id) || states.get(id)?.running) {
      return;
    }
    const state = states.get(id) ?? { outcome: notRun() };
    states.set(id, state);
    state.running = true;
    // The last outcome stays while the new run works.
    state.outcome = { ...state.outcome, detail: 'running' };
    try {
      state.outcome = await probeTiers(root, getProvider(configOf(root), id), cheapRun);
    } catch (error) {
      state.outcome = result('fail', error.message);
    }
    state.running = false;
  };

  const checks = () => {
    const cfg = configOf(root);
    const known = listProviders();
    const ids = [...new Set([...providerSet(root), ...states.keys()])].filter((id) => known.includes(id));
    return Array.from(ids, (provider) => ({
      ...HEAD,
      title: `${TITLE} (${getProvider(cfg, provider).displayName})`,
      provider,
      ...(states.get(provider)?.outcome ?? notRun()),
    }));
  };

  return { tick, run, checks };
}
