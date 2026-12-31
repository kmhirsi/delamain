import { nameEl } from './plan-part-view.mjs';
import { partsIn } from './plan-parts.mjs';

const SPOKEN = ['.talk-say', '.pf-what', '.pf-answer', '.talk-you'];
const LEAVE = new Set(['A', 'BUTTON', 'PRE', 'TEXTAREA']);
const VERB = /^\s+(?:the|a|an|it|its|this|that|these|those|your|to|on|off|from|back|between|over)\b/iu;

const escaped = (name) => name.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);
const isPhrase = (name) => /\s/u.test(name.trim());
const starts = (text, at) => /(?:^|[.!?:]\s+)$/u.test(text.slice(0, at));

export function namesIn(text, names) {
  const known = names.toSorted((a, b) => b.length - a.length);
  if (known.length === 0) {
    return [text];
  }
  const any = new RegExp(
    String.raw`(?<![\p{L}\p{N}_/.-])(?:${known.map((one) => `${escaped(one)}${isPhrase(one) ? 's?' : ''}`).join('|')})(?![\p{L}\p{N}_/-])`,
    'giu',
  );
  const out = [];
  let end = 0;
  for (const { 0: said, index } of text.matchAll(any)) {
    const name = known.find((one) => said.toLowerCase().startsWith(one.toLowerCase()));
    const after = index + said.length;
    const verb = starts(text, index) && VERB.test(text.slice(after));
    if (isPhrase(name) || (said === name && !verb)) {
      out.push(text.slice(end, index), { name, said });
      end = after;
    }
  }
  return [...out, text.slice(end)].filter((one) => one !== '');
}

const textOf = (node) => (typeof node === 'string' ? node : node.nodeType === 3 ? node.data : null);

const linked = (one) => (typeof one === 'string' ? one : nameEl(one.name, one.said));

function link(el, names) {
  const kids = [...el.childNodes];
  const next = kids.flatMap((kid) => {
    const text = textOf(kid);
    if (text === null) {
      if (kid.tagName && !LEAVE.has(kid.tagName.toUpperCase())) {
        link(kid, names);
      }
      return [kid];
    }
    const parts = namesIn(text, names);
    return parts.some((one) => one.name) ? parts.map(linked) : [kid];
  });
  if (next.length !== kids.length || next.some((one, i) => one !== kids[i])) {
    el.replaceChildren(...next);
  }
}

export function linkNames(el, session) {
  const { changed } = partsIn(session);
  const names = changed.map(({ name }) => name);
  if (names.length === 0) {
    return el;
  }
  for (const log of ['.pf-turns', '.talk-log'].flatMap((one) => Array.from(el.querySelectorAll(one)))) {
    for (const spoken of SPOKEN) {
      for (const said of log.querySelectorAll(spoken)) {
        link(said, names);
      }
    }
  }
  for (const [at, one] of [...el.querySelectorAll('.uc-name')].entries()) {
    one.setAttribute('data-item', `said:${at}:${one.dataset.uc}`);
  }
  return el;
}
