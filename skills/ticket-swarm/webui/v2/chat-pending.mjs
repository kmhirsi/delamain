// Optimistic send of the orchestrator chat: a sent message shows at once as a pending row until the chat event echoes it.

const isUser = (m) => m.kind === 'user' || m.from === 'you';

/** How many user messages the transcript holds. */
export function userCount(transcript) {
  return transcript.filter(isUser).length;
}

/**
 * The pending entries that `transcript` does not echo yet. `pending` is `{ id, text, before }[]`: `before` counts
 * the user rows at send. An echo is a user row of the same text at a user index >= `before`; each clears one
 * entry, oldest first.
 */
export function stillSending(transcript, pending) {
  const users = transcript.filter(isUser);
  const used = new Set();
  return pending.filter((p) => {
    const at = users.findIndex((m, i) => i >= (p.before ?? 0) && !used.has(i) && m.text === p.text);
    if (at < 0) {
      return true;
    }
    used.add(at);
    return false;
  });
}

/**
 * The transcript with the pending messages the server has not echoed yet, at the end, in order.
 * @param {{ kind: string, text: string }[]} transcript
 * @param {{ text: string, before: number }[]} pending
 */
export function mergePending(transcript, pending) {
  return [
    ...transcript,
    ...stillSending(transcript, pending).map((p) => ({ kind: 'user', text: p.text, pending: true })),
  ];
}
