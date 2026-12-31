import { h } from '../../shell/dom.mjs';

const SIGNS = { removed: '−', added: '+' };

export async function codeRows(monaco, lines, language, tone) {
  const html = await monaco.editor.colorize(lines.join('\n'), language, { tabSize: 2 });
  const holder = h('template');
  holder.innerHTML = html;
  const rows = [[]];
  for (const node of holder.content.childNodes) {
    if (node.nodeName === 'BR') {
      rows.push([]);
    } else {
      rows.at(-1).push(node);
    }
  }
  return h(
    'div',
    { class: 'ed-rows', 'data-tone': tone },
    ...lines.map((_, i) => h('div', { 'data-sign': SIGNS[tone] ?? '' }, ...(rows[i] ?? []))),
  );
}
