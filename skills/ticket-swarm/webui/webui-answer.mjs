// The action `answer` of the Web UI: the commands of a decision's option, then its answer file. An answer to a
// question that its tool call no longer waits for goes to the conversation in a new turn (`webui-orch-answers.mjs`).
import path from 'node:path';
import { allDecisions, answeredIds, writeAnswer } from '../runner/interface-decisions.mjs';
import { readJson, readText } from '../runner/interface-files.mjs';
import { holdId, logLines, ticketAlerts } from '../runner/interface-files.mjs';
import { ActionError } from './webui-http.mjs';

/** The open stop of run `key` whose Hold is `id`, as a decision: Hold runs nothing. Null with no such stop. */
function heldStop(dir, key, id) {
  const lines = logLines(readText(path.join(dir, `${key}.log`)));
  const tickets = readJson(path.join(dir, `${key}.json`))?.tickets ?? {};
  const stops = ticketAlerts({ key, lines, tickets, rerun: null }).filter((a) => a.kind !== 'need');
  const stop = stops.find((a) => holdId(key, lines, a) === id);
  if (!stop || answeredIds(dir).has(id)) {
    return null;
  }
  return { id, key, ticket: stop.ticket, options: [{ label: 'Hold', action: { run: [] } }] };
}

/**
 * What `POST /action` `{ key, action: 'answer', args: { id, label } }` runs. `done` writes the answer, once
 * every command ended well.
 */
export function answerJob(root, { key, args }) {
  const dir = path.join(root, '.claude', 'swarm');
  const { id, label } = args ?? {};
  const decision = allDecisions(dir, new Date()).find((d) => d.id === id && d.key === key) ?? heldStop(dir, key, id);
  if (!decision) {
    throw new ActionError('This decision is not open.');
  }
  const found = decision.options.find((o) => o.label === label);
  if (!found?.action.run) {
    throw new ActionError(`The decision has no answer "${label}".`);
  }
  return {
    key,
    action: 'answer',
    kind: `${key}/answer/${id}`,
    n: decision.ticket,
    runs: found.action.run,
    log: { id, label },
    done: () => writeAnswer(dir, id, label),
  };
}
