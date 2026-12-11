// The answers of the Orchestrator and chat questions that no tool call took: each goes to its conversation in a
// new turn.
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { deliveredFile, takenFile } from '../../mcp/ask-mcp.mjs';
import { answerFile, askDir, requestFile, writeAnswer } from '../../runner/interface-decisions.mjs';
import { listFiles, readJson } from '../../runner/interface-files.mjs';

const QUESTION = /^(?<id>question-[\w-]+)\.json$/u;

/** The answer of question `request` `id`: the owner's, else its default once its time ran out; null with none. */
function answerOf(dir, id, request, now) {
  const label = readJson(answerFile(dir, id))?.label;
  if (typeof label === 'string') {
    return label;
  }
  const { since, timeoutMin, default: fallback } = request;
  const ended = typeof timeoutMin === 'number' && now.getTime() >= Date.parse(since) + timeoutMin * 60e3;
  if (!ended || typeof fallback !== 'string') {
    return null;
  }
  writeAnswer(dir, id, fallback);
  return fallback;
}

/** The message that brings answer `label` of question `text` into the conversation. */
export const answerMessage = (text, label) => `Answer to your question "${text}": ${label}`;

/**
 * Send each answer of an Orchestrator or chat question that no tool call took (it timed out, or its turn
 * ended) to its conversation, once its turn is over. `live(parent)` says a turn of `p<parent>` runs; `send`
 * starts the next turn with the text.
 * @param {string} root
 * @param {{ live: (parent: number) => boolean, send: (parent: number, text: string) => void, now?: Date }} how
 * @returns {string[]} the ids sent
 */
export function deliverAnswers(root, { live, send, now = new Date() }) {
  const dir = path.join(root, '.claude', 'swarm');
  const sent = [];
  for (const file of listFiles(askDir(dir))) {
    const id = QUESTION.exec(file)?.groups.id;
    if (!id || existsSync(takenFile(dir, id)) || existsSync(deliveredFile(dir, id))) {
      continue;
    }
    const request = readJson(requestFile(dir, id));
    const parent = Number(/^p(?<n>\d+)$/u.exec(request?.key ?? '')?.groups.n);
    // A turn that runs may still take the answer through its tool call.
    if (!parent || typeof request.text !== 'string' || live(parent)) {
      continue;
    }
    const label = answerOf(dir, id, request, now);
    if (label === null) {
      continue;
    }
    let error = null;
    try {
      send(parent, answerMessage(request.text, label));
      sent.push(id);
    } catch (failure) {
      // A conversation that cannot take it (no session) is not tried again.
      error = failure.message;
    }
    writeFileSync(deliveredFile(dir, id), JSON.stringify({ t: now.toISOString(), label, error }));
  }
  return sent;
}
