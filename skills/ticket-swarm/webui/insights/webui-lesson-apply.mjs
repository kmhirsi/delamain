import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readText } from '../../runner/interface-files.mjs';
import { movable, NOTES, notesFile, notesParts, oneLine, setStatus, trimEnd } from './webui-lessons.mjs';

function changeOf({ root, home }, lesson) {
  const action = typeof lesson.action === 'string' ? { kind: 'rubric', text: lesson.title } : lesson.action;
  const line = `- ${oneLine(action.text)}`;
  if (action.kind === 'prompt') {
    const file = `.claude/agents/swarm-${action.role ?? 'coder'}.md`;
    return { file, full: path.join(root, ...file.split('/')), line, notes: false };
  }
  if (lesson.scope === 'all') {
    return { file: '~/.claude/CLAUDE.md', full: path.join(home, '.claude', 'CLAUDE.md'), line, notes: false };
  }
  return { file: NOTES, full: notesFile(root), line, notes: true };
}

export function previewChange({ root, home, id }) {
  const lesson = movable({ root, home, id, status: 'applied' });
  const { file, full, line } = changeOf({ root, home }, lesson);
  return { id, file, line, present: readText(full).split(/\r?\n/u).includes(line) };
}

function addNote(root, line) {
  const { top, section, rest } = notesParts(root);
  const after = [];
  for (const part of [section, rest].filter((p) => p.length > 0)) {
    after.push('', ...trimEnd(part));
  }
  const notes = trimEnd(top);
  const gap = notes.at(-1)?.startsWith('- ') ? [] : [''];
  mkdirSync(path.dirname(notesFile(root)), { recursive: true });
  writeFileSync(notesFile(root), `${[...notes, ...gap, line, ...after].join('\n')}\n`);
}

export function applyLesson({ root, home, id, now = new Date() }) {
  const lesson = movable({ root, home, id, status: 'applied' });
  const change = previewChange({ root, home, id });
  if (lesson.status === 'new' && !change.present) {
    const { full, line, notes } = changeOf({ root, home }, lesson);
    if (notes) {
      addNote(root, line);
    } else {
      const text = readText(full).replace(/\s+$/u, '');
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, `${text ? `${text}\n` : ''}${line}\n`);
    }
  }
  return { lesson: setStatus({ root, home, id, status: 'applied', now }), change };
}
