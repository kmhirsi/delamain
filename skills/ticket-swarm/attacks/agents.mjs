import { cheapRun } from '../health/review-record.mjs';
import { REPAIR_SCHEMA, SABOTAGE_SCHEMA, repairAsk, sabotageAsk } from './ask.mjs';

const WAIT_MS = 10 * 60e3;

async function answerTo(prompt, schema, { root, provider, run }) {
  try {
    const answer = await run({ root, provider, prompt, schema, role: 'attack', timeoutMs: WAIT_MS });
    return answer.status === 'pass' ? answer : { error: `The agent gave no answer: ${answer.detail}` };
  } catch (error) {
    return { error: `The agent could not start: ${error.message}` };
  }
}

export function attackAgents({ root, provider = null, threat, model, language, tree, run = cheapRun }) {
  const given = { root, provider, run };
  return {
    repair: ({ attack, told }) =>
      answerTo(repairAsk(threat, model, { language, tree, attack, told }), REPAIR_SCHEMA, given),
    sabotage: ({ refused }) => answerTo(sabotageAsk(threat, model, { refused }), SABOTAGE_SCHEMA, given),
  };
}
