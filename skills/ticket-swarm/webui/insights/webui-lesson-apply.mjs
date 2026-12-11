// Apply a lesson of the retro (SPEC 5.7): the line its action adds, shown before it is written, then written.
// A prompt action adds to the agent file of its role; a repo lesson to the repo notes; a lesson for all repos to
// `~/.claude/CLAUDE.md`.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readText } from '../../runner/interface-files.mjs';
import { movable, NOTES, notesFile, notesParts, oneLine, setStatus, trimEnd } from './webui-lessons.mjs';

/** The file and the line that applying `lesson` adds. A string action is a line of the planning notes. */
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

/**
 * What applying the lesson `id` writes, before it writes it: `{ id, file, line, present }`. `present` is true
 * when the file holds the line already.
 * @param {{ root: string, home: string, id: string }} input
 */
export function previewChange({ root, home, id }) {
  const lesson = movable({ root, home, id, status: 'applied' });
  const { file, full, line } = changeOf({ root, home }, lesson);
  return { id, file, line, present: readText(full).split(/\r?\n/u).includes(line) };
}

/** Add `line` to the planning notes, at the end of the notes and before the Lessons section. */
function addNote(root, line) {
  const { top, section, rest } = notesParts(root);
  const after = [];
  for (const part of [section, rest].filter((p) => p.length > 0)) {
    after.push('', ...trimEnd(part));
  }
  const notes = trimEnd(top);
  // A list in Markdown needs a blank line after a heading or a paragraph.
  const gap = notes.at(-1)?.startsWith('- ') ? [] : [''];
  mkdirSync(path.dirname(notesFile(root)), { recursive: true });
  writeFileSync(notesFile(root), `${[...notes, ...gap, line, ...after].join('\n')}\n`);
}

/**
 * Apply the lesson `id`: write its change, then mark it applied. Returns the lesson and the change.
 * @param {{ root: string, home: string, id: string, now?: Date }} input
 */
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
