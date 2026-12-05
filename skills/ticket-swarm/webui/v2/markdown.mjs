// A small Markdown renderer that sanitises. It builds elements with text only, never from HTML: no script, no raw
// HTML and no handler can reach the page.
import { h } from './dom.mjs';

const BLOCKED = /<(script|style|iframe|object|template|noscript)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/giu;
const TAGS =
  'a|abbr|applet|audio|b|base|blockquote|body|br|button|center|code|dd|details|div|dl|dt|em|embed|form|h[1-6]|head|' +
  'hr|html|i|iframe|img|input|kbd|li|link|math|meta|object|ol|p|pre|s|script|section|source|span|strong|style|sub|' +
  'summary|sup|svg|table|tbody|td|textarea|th|thead|tr|u|ul|video';
const ATTRS = `(?:"[^"]*"|'[^']*'|[^'">])*`;
// A known HTML tag, any tag with an inline handler, or a comment. A placeholder like `<value>` stays as text.
const HTML = new RegExp(
  `<!--[\\s\\S]*?-->|</?(?:${TAGS})(?![\\w-])${ATTRS}>|<[a-z][\\w:-]*(?=[^>]*[\\s/]on\\w+\\s*=)${ATTRS}>`,
  'giu',
);
const INLINE =
  /(?<code>(`+)[\s\S]*?\2)|!?\[(?<label>(?:[^[\]]|\[[^\]]*\])*)\]\((?<url>[^()\s]*(?:\([^()\s]*\))?[^()\s]*)(?:\s+"[^"]*")?\)|\*\*(?<strong>[\s\S]+?)\*\*|(?<![\w*])\*(?<em>[^*\s](?:[^*]*[^*\s])?)\*(?![\w*])|(?<!\w)_(?<under>[^_\s](?:[^_]*[^_\s])?)_(?!\w)|<(?<auto>https?:\/\/[^\s<>]+)>/gu;
const SAFE_URL = /^(?:https?:|mailto:|#health(?:\/|$))/iu;
const ITEM = /^(?<indent>[ \t]*)(?<marker>[-*+]|\d+[.)])[ \t]+(?<text>.*)$/u;
const HEADING = /^(?<level>#{1,6})[ \t]+(?<text>.*?)[ \t#]*$/u;
const FENCE = /^[ \t]*(?<mark>```+|~~~+)/u;
const RULE = /^[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/u;
const TABLE_RULE = /^[ \t]*\|?[ \t:]*-{2,}[-| \t:]*$/u;
const QUOTE = /^[ \t]*>[ \t]?/u;

/** `text` with no script, no other raw HTML and no comment. */
const clean = (text) => text.replaceAll(BLOCKED, '').replaceAll(HTML, '');

function link(label, url) {
  if (!SAFE_URL.test(url)) {
    return h('span', {}, ...inline(label));
  }
  const away = url.startsWith('#') ? {} : { target: '_blank', rel: 'noopener noreferrer' };
  return h('a', { href: url, ...away }, ...inline(label));
}

function piece({ code, label, url, strong, em, under, auto }) {
  if (code) {
    const ticks = /^`+/u.exec(code)[0].length;
    return h('code', {}, code.slice(ticks, -ticks));
  }
  if (url !== undefined) {
    return link(label, url);
  }
  if (auto) {
    return link(auto, auto);
  }
  return strong ? h('strong', {}, ...inline(strong)) : h('em', {}, ...inline(em ?? under));
}

/** The nodes and texts of one run of inline Markdown. Code spans keep their text; other text loses its HTML. */
function inline(text) {
  // The code spans step aside while the HTML goes, so that a tag inside one stays.
  const codes = [];
  const held = text.replaceAll(/(`+)[\s\S]*?\1/gu, (code) => `${codes.push(code) - 1}`);
  const safe = clean(held).replaceAll(/(\d+)/gu, (_, at) => codes[Number(at)]);
  const out = [];
  let end = 0;
  for (const match of safe.matchAll(INLINE)) {
    out.push(safe.slice(end, match.index), piece(match.groups));
    end = match.index + match[0].length;
  }
  out.push(safe.slice(end));
  return out.filter((part) => part !== '');
}

function fenced(lines, at) {
  const { mark } = FENCE.exec(lines[at]).groups;
  let end = at + 1;
  while (end < lines.length && !lines[end].trim().startsWith(mark)) {
    end += 1;
  }
  const code = h('code', {}, lines.slice(at + 1, end).join('\n'));
  return [h('pre', {}, code), end + 1];
}

const cells = (line) =>
  line
    .trim()
    .replaceAll(/^\||(?<!\\)\|$/gu, '')
    .split(/(?<!\\)\|/u)
    .map((cell) => cell.trim().replaceAll('\\|', '|'));

const tableRow = (line, tag) => h('tr', {}, ...cells(line).map((cell) => h(tag, {}, ...inline(cell))));

function table(lines, at) {
  let end = at + 2;
  while (end < lines.length && lines[end].includes('|')) {
    end += 1;
  }
  const body = lines.slice(at + 2, end).map((line) => tableRow(line, 'td'));
  return [h('table', {}, h('thead', {}, tableRow(lines[at], 'th')), h('tbody', {}, ...body)), end];
}

/** A list and the lists nested in it. */
function list(lines, at) {
  const first = ITEM.exec(lines[at]).groups;
  const depth = first.indent.length;
  const items = [];
  let end = at;
  while (end < lines.length) {
    const item = ITEM.exec(lines[end])?.groups;
    if (item && item.indent.length === depth) {
      items.push({ text: [item.text], nested: [] });
      end += 1;
    } else if (item && item.indent.length > depth) {
      const [nested, next] = list(lines, end);
      items.at(-1).nested.push(nested);
      end = next;
    } else if (!item && /^[ \t]+\S/u.test(lines[end]) && !FENCE.test(lines[end])) {
      items.at(-1).text.push(lines[end].trim());
      end += 1;
    } else {
      break;
    }
  }
  const tag = /\d/u.test(first.marker) ? 'ol' : 'ul';
  const kids = items.map(({ text, nested }) => h('li', {}, ...inline(text.join(' ')), ...nested));
  return [h(tag, {}, ...kids), end];
}

const startsTable = (lines, at) => lines[at].includes('|') && TABLE_RULE.test(lines[at + 1] ?? '');

const startsBlock = (lines, at) =>
  [HEADING, FENCE, RULE, ITEM, QUOTE].some((pattern) => pattern.test(lines[at])) || startsTable(lines, at);

/** The block that starts at line `at`, and the line after it. */
function block(lines, at) {
  const line = lines[at];
  if (FENCE.test(line)) {
    return fenced(lines, at);
  }
  const heading = HEADING.exec(line)?.groups;
  if (heading) {
    return [h(`h${heading.level.length}`, {}, ...inline(heading.text)), at + 1];
  }
  if (RULE.test(line)) {
    return [h('hr'), at + 1];
  }
  if (startsTable(lines, at)) {
    return table(lines, at);
  }
  if (ITEM.test(line)) {
    return list(lines, at);
  }
  let end = at + 1;
  if (QUOTE.test(line)) {
    while (end < lines.length && QUOTE.test(lines[end])) {
      end += 1;
    }
    const quoted = lines.slice(at, end).map((l) => l.replace(QUOTE, ''));
    return [h('blockquote', {}, ...blocks(quoted)), end];
  }
  while (end < lines.length && lines[end].trim() && !startsBlock(lines, end)) {
    end += 1;
  }
  return [h('p', {}, ...inline(lines.slice(at, end).join('\n'))), end];
}

function blocks(lines) {
  const out = [];
  let at = 0;
  while (at < lines.length) {
    if (lines[at].trim()) {
      const [node, next] = block(lines, at);
      out.push(node);
      at = next;
    } else {
      at += 1;
    }
  }
  return out;
}

/** `text` without the raw HTML blocks that span lines; fenced code stays as written. */
function strip(text) {
  const fences = [];
  const held = text.replaceAll(/^[ \t]*(```|~~~)[\s\S]*?(?:^[ \t]*\1.*$|(?![\s\S]))/gmu, (code) => {
    return `${fences.push(code) - 1}`;
  });
  const safe = held.replaceAll(
    /^[ \t]*<(?:script|style|iframe|object|template|noscript)\b[\s\S]*?(?:<\/(?:script|style|iframe|object|template|noscript)\s*>|(?![\s\S]))/gimu,
    '',
  );
  return safe.replaceAll(/^[ \t]*<!--[\s\S]*?-->/gmu, '').replaceAll(/(\d+)/gu, (_, at) => fences[Number(at)]);
}

/** The elements of the Markdown text `text`, without its frontmatter. */
export function renderMarkdown(text) {
  const body = text.replaceAll('\r\n', '\n').replace(/^---\n[\s\S]*?\n---(?:\n|$)/u, '');
  return blocks(strip(body).split('\n'));
}
