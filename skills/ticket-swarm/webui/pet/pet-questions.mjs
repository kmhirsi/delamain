export const QUESTION_TOOL = 'AskUserQuestion';
const ANSWER_MAX = 4000;
const BEST = /\s*\((?:recommended)\)\s*$/iu;

const words = (value) => (typeof value === 'string' ? value.trim() : '');

function optionOf(given) {
  const value = words(given?.label);
  return value
    ? [{ value, label: value.replace(BEST, ''), note: words(given.description), best: BEST.test(value) }]
    : [];
}

export function questionsOf(tool, input) {
  if (tool !== QUESTION_TOOL || !Array.isArray(input?.questions)) {
    return null;
  }
  const questions = input.questions.map((one) => ({
    text: words(one?.question),
    head: words(one?.header),
    several: one?.multiSelect === true,
    options: (Array.isArray(one?.options) ? one.options : []).flatMap(optionOf),
  }));
  return questions.length > 0 && questions.every((one) => one.text) ? questions : null;
}

export function checkAnswers(questions, given) {
  const answers = Array.isArray(given) ? given.map((one) => words(one).slice(0, ANSWER_MAX)) : [];
  return answers.length === questions.length && answers.every(Boolean) ? answers : null;
}

export const answeredInput = (input, questions, answers) => ({
  ...input,
  answers: Object.fromEntries(questions.map((one, at) => [one.text, answers[at]])),
});
