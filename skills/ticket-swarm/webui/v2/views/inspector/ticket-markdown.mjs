// The Markdown of a ticket text as elements: headings, lists, code, quotes and paragraphs, with inline code, bold,
// italic and web links. The text stays data: no HTML of it is read.
import { h } from '../../shell/dom.mjs';

const FENCE = /^\s*(?:```|~~~)/u;
const HEADING = /^\s{0,3}(?<marks>#{1,6})\s+(?<text>.*)$/u;
const ITEM = /^(?<indent>\s*)(?<mark>[-*+]|\d+[.)])\s+(?<text>.*)$/u;
const QUOTE = /^\s*>\s?/u;
const INLINE =
  /`(?<code>[^`]+)`|\*\*(?<bold>.+?)\*\*|\*(?<italic>[^\s*](?:[^*]*[^\s*])?)\*|\[(?<label>[^\]]+)\]\((?<url>https?:\/\/[^\s)]+)\)/gu;

function span({ code, bold, italic, label, url }) {
  if (code !== undefined) {
    return h('code', {}, code);
  }
  if (bold !== undefined) {
    return h('strong', {}, ...inline(bold));
  }
  if (italic !== undefined) {
    return h('em', {}, ...inline(italic));
  }
  return h('a', { href: url, target: '_blank', rel: 'noreferrer' }, label);
}

function inline(text) {
  const out = [];
  let at = 0;
  for (const match of text.matchAll(INLINE)) {
    out.push(text.slice(at, match.index), span(match.groups));
    at = match.index + match[0].length;
  }
  out.push(text.slice(at));
  return out.filter((part) => part !== '');
}

/**
 * The lines of `text`, each with `code` true when it is in or on a code fence.
 * @param {string} text
 */
export function fenced(text) {
  let open = false;
  return String(text ?? '')
    .split(/\r?\n/u)
    .map((line) => {
      const fence = FENCE.test(line);
      const code = open || fence;
      open = fence ? !open : open;
      return { line, code, fence };
    });
}

/** One list item; a `[ ]` or `[x]` at its start is a check box. */
function item(text) {
  const task = /^\[(?<done>[ xX])\]\s+(?<rest>.*)$/u.exec(text);
  if (!task) {
    return h('li', {}, ...inline(text));
  }
  const box = h('input', { type: 'checkbox', disabled: true, checked: task.groups.done !== ' ' });
  return h('li', { class: 'task' }, box, ' ', ...inline(task.groups.rest));
}

/** The lists of `items`; an item with more indent starts a list in the item before it. */
function lists(items) {
  const root = [];
  const stack = [];
  for (const { indent, mark, text } of items) {
    while (stack.length > 1 && indent < stack.at(-1).indent) {
      stack.pop();
    }
    let top = stack.at(-1);
    if (!top || indent > top.indent) {
      const list = h(/\d/u.test(mark) ? 'ol' : 'ul');
      if (top) {
        top.list.lastElementChild.append(list);
      } else {
        root.push(list);
      }
      top = { indent, list };
      stack.push(top);
    }
    top.list.append(item(text));
  }
  return root;
}

/** The blocks of the lines: each one has a kind and its lines. */
function blocks(lines) {
  const out = [];
  let open = null;
  const start = (kind) => {
    if (open?.kind !== kind) {
      open = { kind, parts: [] };
      out.push(open);
    }
    return open.parts;
  };
  for (const { line, code, fence } of lines) {
    const found = ITEM.exec(line);
    const heading = HEADING.exec(line);
    if (code) {
      if (fence && open?.kind === 'code') {
        open = null;
      } else if (fence) {
        start('code');
      } else {
        start('code').push(line);
      }
    } else if (line.trim() === '') {
      open = null;
    } else if (heading) {
      out.push({ kind: 'heading', parts: [heading.groups] });
      open = null;
    } else if (found) {
      const { indent, mark, text } = found.groups;
      start('list').push({ indent: indent.length, mark, text });
    } else if (QUOTE.test(line)) {
      start('quote').push(line.replace(QUOTE, ''));
    } else if (open?.kind === 'list' && /^\s/u.test(line)) {
      // A wrapped line of the item before.
      open.parts.at(-1).text += ` ${line.trim()}`;
    } else {
      start('text').push(line.trim());
    }
  }
  return out;
}

const DRAW = {
  code: (parts) => [h('pre', {}, h('code', {}, parts.join('\n')))],
  heading: ([{ marks, text }]) => [h(marks.length < 3 ? 'h3' : 'h4', {}, ...inline(text))],
  list: lists,
  quote: (parts) => [h('blockquote', {}, ...inline(parts.join(' ')))],
  text: (parts) => [h('p', {}, ...inline(parts.join(' ')))],
};

/** The element of the Markdown `text`. */
export const markdown = (text) =>
  h('div', { class: 'markdown' }, ...blocks(fenced(text)).flatMap(({ kind, parts }) => DRAW[kind](parts)));
