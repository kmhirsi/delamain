const WORDS_MOST = 5;
const NAME_MOST = 40;
const TRIM_WORDS = 4;
const TRIM_MOST = 32;

const LEAD =
  /^(?:please|hey|hi|ok(?:ay)?|so|and|also|can(?: you)?|could you|i(?: would|'d) like(?: to)?|i want(?: to)?|we (?:currently )?(?:need|want|have)(?: to)?|let'?s|make it so(?: that)?(?: (?:we|i|you))?|(?:the |a )?new feature|the|an?)(?:[\s,:]+|$)/iu;
const TAIL = /\s(?:to|and|or|of|for|the|an?|with|in|on|so|that|which|is|are|by|from|not|we|i|it)$/iu;

const oneLine = (value) => (typeof value === 'string' ? value.replaceAll(/\s+/gu, ' ').trim() : '');
const capital = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

function without(text, rule) {
  let left = text;
  while (rule.test(left)) {
    left = left.replace(rule, '');
  }
  return left;
}

export function nameField(value) {
  const name = oneLine(value).replaceAll(/^["'`]+|["'`.,;:]+$/gu, '');
  const words = name.split(' ').length;
  return name && words <= WORDS_MOST && name.length <= NAME_MOST ? name : null;
}

function trimmed(idea) {
  const line = oneLine(String(idea ?? '').split('\n', 1)[0]);
  const words = (without(line, LEAD) || line).split(/[.:;!?](?:\s|$)/u, 1)[0].split(' ');
  let kept = words.slice(0, TRIM_WORDS);
  while (kept.length > 1 && kept.join(' ').length > TRIM_MOST) {
    kept = kept.slice(0, -1);
  }
  const name = without(kept.join(' '), TAIL).replace(/[,;:.]+$/u, '');
  return capital(name.length > TRIM_MOST ? `${name.slice(0, TRIM_MOST - 1)}…` : name);
}

export const nameOf = ({ name, idea, issue }) =>
  nameField(name) ?? (trimmed(idea) || (issue ? `Issue #${issue}` : 'Untitled plan'));
