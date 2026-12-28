const LETTERS = 'ABCDEF';
const WANTS = /^It wants to /u;

const one = (questions) => (questions?.length === 1 ? questions[0] : null);

function answersOf({ chat, ask, questions, always }) {
  if (!questions) {
    return [
      { label: 'Yes', action: { id: chat, ask, choice: 'yes' } },
      ...(always ? [{ label: 'Yes, for this chat', action: { id: chat, ask, choice: 'always' } }] : []),
      { label: 'No', action: { id: chat, ask, choice: 'no' } },
    ];
  }
  const question = one(questions);
  return question && !question.several
    ? question.options.map(({ label, value }) => ({ label, action: { id: chat, ask, answers: [value] } }))
    : [];
}

function wordsOf({ questions, title, detail }) {
  const question = one(questions);
  if (question) {
    const notes = question.options.map(({ label, note }) => (note ? `${label}: ${note}` : label));
    return { reason: question.text, detail: [question.text, ...notes].join('\n') };
  }
  if (questions) {
    return { reason: `${questions.length} questions`, detail: questions.map((each) => each.text).join('\n') };
  }
  const reason = `Needs your OK to ${title.replace(WANTS, '')}`;
  return { reason, detail: detail || reason };
}

export const chatItem = (waiting) => ({
  id: `chat|${waiting.chat}|${waiting.ask}`,
  kind: 'chat',
  source: 'chat',
  chat: waiting.chat,
  key: null,
  ticket: null,
  title: waiting.name || 'A chat',
  ...wordsOf(waiting),
  at: new Date(waiting.at).toISOString(),
  deadline: null,
  answers: answersOf(waiting).map(({ label, action }, at) => ({ letter: LETTERS[at], label, action })),
});
