import { docAt, onDocs, pathOf } from './docs.mjs';

const PICK = 'delamain.pick';
const START = /^<{7}(?: |$)/u;
const BASE = /^\|{7}(?: |$)/u;
const MIDDLE = /^={7}$/u;
const END = /^>{7}(?: |$)/u;

export function conflictsIn(lines) {
  const found = [];
  let now = null;
  for (const [i, line] of lines.entries()) {
    if (START.test(line)) {
      now = { start: i, mine: [], theirs: [], side: 'mine' };
    } else if (now && BASE.test(line)) {
      now.side = 'base';
    } else if (now && MIDDLE.test(line)) {
      now.side = 'theirs';
      now.middle = i;
    } else if (now && END.test(line) && now.side === 'theirs') {
      found.push({ start: now.start, middle: now.middle, end: i, mine: now.mine, theirs: now.theirs });
      now = null;
    } else if (now && now.side !== 'base') {
      now[now.side].push(line);
    }
  }
  return found;
}

const CHOICES = [
  ['Keep yours', ({ mine }) => mine],
  ['Keep the other', ({ theirs }) => theirs],
  ['Keep both', ({ mine, theirs }) => [...mine, ...theirs]],
];

const whole = (monaco, from, to, className) => ({
  range: new monaco.Range(from + 1, 1, to + 1, 1),
  options: { isWholeLine: true, className },
});

export function teachConflicts(monaco) {
  monaco.editor.registerCommand(PICK, (_, path, start, choice) => {
    const { model } = docAt(path);
    const lines = model.getLinesContent();
    const conflict = conflictsIn(lines).find((one) => one.start === start);
    if (!conflict) {
      return;
    }
    const into = CHOICES[choice][1](conflict);
    const last = conflict.end + 1 === lines.length;
    const range = last
      ? new monaco.Range(start + 1, 1, lines.length, model.getLineMaxColumn(lines.length))
      : new monaco.Range(start + 1, 1, conflict.end + 2, 1);
    const text = last ? into.join('\n') : into.map((line) => `${line}\n`).join('');
    model.pushStackElement();
    model.pushEditOperations([], [{ range, text }], () => null);
    model.pushStackElement();
  });
  monaco.languages.registerCodeLensProvider(
    { scheme: 'repo' },
    {
      provideCodeLenses: (model) => ({
        lenses: conflictsIn(model.getLinesContent()).flatMap(({ start }) =>
          CHOICES.map(([title], choice) => ({
            range: new monaco.Range(start + 1, 1, start + 1, 1),
            command: { id: PICK, title, arguments: [pathOf(model.uri), start, choice] },
          })),
        ),
        dispose: () => {},
      }),
    },
  );
  const marks = new Map();
  const draw = (doc) => {
    if (!doc.model) {
      return;
    }
    marks.set(
      doc.path,
      doc.model.deltaDecorations(
        marks.get(doc.path) ?? [],
        conflictsIn(doc.model.getLinesContent()).flatMap(({ start, middle, end }) => [
          whole(monaco, start, middle - 1, 'ed-mine'),
          whole(monaco, middle + 1, end, 'ed-theirs'),
        ]),
      ),
    );
  };
  onDocs((what, doc) => {
    if (['edited', 'opened', 'settled'].includes(what)) {
      draw(doc);
    }
  });
}
