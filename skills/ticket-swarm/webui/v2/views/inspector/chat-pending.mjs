const isUser = (m) => m.kind === 'user' || m.from === 'you';

export function userCount(transcript) {
  return transcript.filter(isUser).length;
}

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

export function mergePending(transcript, pending) {
  return [
    ...transcript,
    ...stillSending(transcript, pending).map((p) => ({ kind: 'user', text: p.text, pending: true })),
  ];
}
