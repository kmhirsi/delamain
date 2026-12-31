import { h, icon } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';
import { petPrompt } from '../../shell/pet-ask.mjs';
import { call, wordsOf } from './api.mjs';
import { codeRows } from './code-rows.mjs';
import { zoneWidget } from './engine.mjs';
import { diffLines } from './line-diff.mjs';

const MODELS = [
  ['haiku', 'Tier 1'],
  ['sonnet', 'Tier 2'],
  ['opus', 'Tier 3'],
];
const KEY = 'webui.editor.model';
const FENCE = '```';

const linesOf = (editor) => {
  const at = editor.getSelection();
  const last = at.endColumn === 1 && at.endLineNumber > at.startLineNumber ? at.endLineNumber - 1 : at.endLineNumber;
  return { from: at.startLineNumber, to: last };
};

export function askAbout(editor, doc) {
  const { from, to } = linesOf(editor);
  const model = editor.getModel();
  const text = Array.from({ length: to - from + 1 }, (_, i) => model.getLineContent(from + i)).join('\n');
  const spot = from === to ? `line ${from}` : `lines ${from} to ${to}`;
  petPrompt(`About ${doc.path}, ${spot}:\n\n${FENCE}${model.getLanguageId()}\n${text}\n${FENCE}\n\n`);
}

function partOf(monaco, editor) {
  const { from, to } = linesOf(editor);
  const model = editor.getModel();
  const range = new monaco.Range(from, 1, to, model.getLineMaxColumn(to));
  const last = model.getLineCount();
  const text = (a, b) => model.getValueInRange(new monaco.Range(a, 1, b, model.getLineMaxColumn(b)));
  return {
    from,
    to,
    range,
    part: model.getValueInRange(range),
    before: from > 1 ? `${text(1, from - 1)}\n` : '',
    after: to < last ? `\n${text(to + 1, last)}` : '',
  };
}

const button = (words, run, props = {}) => {
  const el = h('button', { type: 'button', 'data-size': 'small', ...props }, ...[words].flat());
  el.addEventListener('click', run);
  return el;
};

async function propose(monaco, editor, doc, { held, text, says, again }) {
  const model = editor.getModel();
  const old = held.part.split('\n');
  const next = text.split('\n');
  const hunks = diffLines(old, next);
  const zones = [];
  const gone = editor.createDecorationsCollection(
    hunks
      .filter(({ from, to }) => to > from)
      .map(({ from, to }) => ({
        range: new monaco.Range(held.from + from, 1, held.from + to - 1, 1),
        options: { isWholeLine: true, className: 'ed-gone', linesDecorationsClassName: 'ed-line ed-line-removed' },
      })),
  );
  const lock = editor.getOption(monaco.editor.EditorOption.readOnly);
  editor.updateOptions({ readOnly: true });
  const { promise, resolve } = Promise.withResolvers();
  const end = (taken) => {
    for (const zone of zones) {
      zone.close();
    }
    gone.clear();
    moved.dispose();
    editor.updateOptions({ readOnly: lock });
    resolve(taken);
    editor.focus();
  };
  const moved = editor.onDidChangeModel(() => end(false));
  const accept = () => {
    end(true);
    editor.pushUndoStop();
    editor.executeEdits('delamain-agent', [{ range: held.range, text }]);
    editor.pushUndoStop();
  };
  const bar = h(
    'div',
    { class: 'ed-proposal', role: 'group', 'aria-label': 'The change of the agent' },
    orb({ model: says.model, role: 'coder', size: 18, still: true }),
    h('b', {}, hunks.length > 0 ? 'Proposed change' : 'The agent changed nothing'),
    h('span', {}, says.ask),
    button([icon('check'), 'Accept'], accept, { class: 'primary', disabled: hunks.length === 0 }),
    button('Refuse', () => end(false)),
    button('Ask again', () => {
      end(false);
      again(says.ask);
    }),
  );
  bar.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      end(false);
    }
  });
  zones.push(zoneWidget(editor, held.from - 1, bar));
  const added = await Promise.all(
    hunks
      .filter(({ at, until }) => until > at)
      .map(async (hunk) => ({
        after: held.from + hunk.to - 1,
        rows: await codeRows(monaco, next.slice(hunk.at, hunk.until), model.getLanguageId(), 'added'),
      })),
  );
  zones.push(...added.map(({ after, rows }) => zoneWidget(editor, after, rows)));
  editor.revealLineInCenterIfOutsideViewport(held.from);
  bar.querySelector('button')?.focus({ preventScroll: true });
  return promise;
}

export function changeWithAgent(monaco, editor, doc, { trusted, say, ask: first = '' }) {
  const held = partOf(monaco, editor);
  const id = crypto.randomUUID();
  const field = h('textarea', { rows: 1, placeholder: 'What should change in these lines?', 'aria-label': 'Change' });
  field.value = first;
  const pick = h(
    'select',
    { 'aria-label': 'Model' },
    ...MODELS.map(([name, words]) => h('option', { value: name }, words)),
  );
  pick.value = localStorage.getItem(KEY) ?? 'sonnet';
  const mark = editor.createDecorationsCollection([
    { range: held.range, options: { isWholeLine: true, className: 'ed-held' } },
  ]);
  const note = h('span', { class: 'ed-ask-note', role: 'status' });
  const seat = h('span', { class: 'ed-ask-orb' }, icon('spark'));
  let running = false;
  const shut = () => {
    if (running) {
      void call('change/stop', { id }).catch(() => null);
    }
    moved.dispose();
    mark.clear();
    zone.close();
    editor.focus();
  };
  const send = async () => {
    const words = field.value.trim();
    if (!words || running) {
      return;
    }
    if (!(await trusted())) {
      return;
    }
    running = true;
    localStorage.setItem(KEY, pick.value);
    const version = editor.getModel().getVersionId();
    go.disabled = true;
    field.disabled = true;
    seat.replaceChildren(orb({ model: pick.value, role: 'coder', size: 20, act: 'writing' }));
    note.textContent = 'The agent writes the change…';
    try {
      const { part, before, after } = held;
      const answer = await call('change', { id, path: doc.path, ask: words, part, before, after, model: pick.value });
      running = false;
      if (editor.getModel()?.getVersionId() !== version) {
        shut();
        say('The lines changed while the agent wrote, so its change was not used.');
        return;
      }
      shut();
      await propose(monaco, editor, doc, {
        held,
        text: answer.text,
        says: { ask: words, model: pick.value },
        again: (ask) => changeWithAgent(monaco, editor, doc, { trusted, say, ask }),
      });
    } catch (error) {
      running = false;
      go.disabled = false;
      field.disabled = false;
      seat.replaceChildren(icon('need'));
      note.textContent = wordsOf(error);
    }
  };
  const go = button([icon('send'), 'Change'], () => void send(), { class: 'primary' });
  const el = h(
    'div',
    { class: 'ed-ask', role: 'group', 'aria-label': 'Change with an agent' },
    seat,
    field,
    pick,
    go,
    button(icon('close'), shut, { class: 'ghost', title: 'Close (Esc)', 'aria-label': 'Close' }),
    note,
  );
  el.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      shut();
    } else if (e.key === 'Enter' && !e.shiftKey && e.target === field) {
      e.preventDefault();
      void send();
    }
  });
  const zone = zoneWidget(editor, held.from - 1, el);
  const moved = editor.onDidChangeModel(shut);
  field.focus();
}
