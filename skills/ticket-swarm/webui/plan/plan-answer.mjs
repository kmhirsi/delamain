const BUT = '\nBut: ';

export const withRemark = (answer, remark) => {
  const text = String(remark ?? '').trim();
  return text ? `${answer}${BUT}${text}` : answer;
};

export function answerParts(answer) {
  if (typeof answer !== 'string') {
    return { text: answer, remark: null };
  }
  const at = answer.indexOf(BUT);
  return at === -1
    ? { text: answer, remark: null }
    : { text: answer.slice(0, at), remark: answer.slice(at + BUT.length).trim() || null };
}
