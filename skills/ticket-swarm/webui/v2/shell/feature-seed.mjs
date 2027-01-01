const CHAT_MAX = 24_000;

let waiting = null;

export function saidIn(thread) {
  const said = (thread?.items ?? [])
    .filter((item) => (item.kind === 'you' || item.kind === 'text') && item.text)
    .map((item) => `${item.kind === 'you' ? 'Owner' : 'Delamain'}: ${item.text}`)
    .join('\n\n');
  return said.length > CHAT_MAX ? `The start is left out.\n\n${said.slice(-CHAT_MAX)}` : said;
}

export function ideaOf({ title, summary, files, findings }) {
  return [
    `${title}\n\n${summary}`,
    files.length > 0 && `It is about:\n${files.map((file) => `- ${file}`).join('\n')}`,
    findings.length > 0 && `Findings it would settle:\n${findings.map((id) => `- ${id}`).join('\n')}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function seedOf(item, thread) {
  return { idea: ideaOf(item.feature), brief: { name: 'The chat with Delamain', text: saidIn(thread) } };
}

export function leaveSeed(seed) {
  waiting = seed;
}

export function takeSeed() {
  const seed = waiting;
  waiting = null;
  return seed;
}
