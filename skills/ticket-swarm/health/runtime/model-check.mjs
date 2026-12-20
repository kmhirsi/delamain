import { getProvider, listProviders } from '../../providers/index.mjs';
import { cheapRun as probeRun } from '../context/probe.mjs';
import { providerSet } from './runtime.mjs';
import { configOf, result } from '../registry/shared.mjs';

const HEAD = { id: 'model-check', group: 'runtime', blocking: false };
const TITLE = 'Models reachable';
const TAIL = 400;
const SCHEMA = {
  type: 'object',
  properties: { status: { type: 'string', enum: ['pass', 'fail'] } },
  required: ['status'],
};
const PROMPT = 'Use no tool. Answer with exactly this JSON: {"status":"pass"}';

const TOO_OLD = /unknown option '?(?<flag>--[a-z-]+)/u;

function explain(detail) {
  const flag = TOO_OLD.exec(detail)?.groups.flag;
  return flag ? `the CLI is too old: it has no ${flag}. Update it (claude update), then run this check again.` : detail;
}

const notRun = () => result('skip', 'not run yet');

const tick = () => {};

function judge({ run, stream, verdict }) {
  if (stream.result && !stream.isError) {
    return { ...verdict, status: 'pass', detail: '' };
  }
  const tail = `${run.out ?? ''}${run.err ?? ''}`.trim().slice(-TAIL);
  const timedOut = run.timedOut ? 'the run timed out' : '';
  const detail = stream.resultText || tail || timedOut || 'the run gave no result';
  return { ...verdict, status: 'fail', detail: explain(detail) };
}

async function probeTiers(root, adapter, cheapRun) {
  const cfg = configOf(root);
  const failed = [];
  for await (const tier of adapter.models) {
    let model = tier;
    try {
      model = adapter.mapModel(tier, cfg);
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

export function modelCheck(root, { cheapRun = probeRun } = {}) {
  const states = new Map();
  const run = async (id) => {
    if (!listProviders().includes(id) || states.get(id)?.running) {
      return;
    }
    const state = states.get(id) ?? { outcome: notRun() };
    states.set(id, state);
    state.running = true;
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
