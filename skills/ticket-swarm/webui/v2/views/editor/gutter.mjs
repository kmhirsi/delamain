import { codeRows } from './code-rows.mjs';
import { h, icon } from '../../shell/dom.mjs';
import { call } from './api.mjs';
import { onDocs, seeSaved } from './docs.mjs';
import { zoneWidget } from './engine.mjs';
import { diffLines, kindOfHunk } from './line-diff.mjs';
import { settings } from './settings.mjs';

const WAIT_MS = 120;
const DAY_MS = 86_400e3;
const LINES_MAX = 60_000;
const RULER = { added: 'charts.green', changed: 'charts.blue', removed: 'charts.red' };
const WORDS = { added: 'New lines', changed: 'Changed lines', removed: 'Lines removed here' };

export async function readBase(doc) {
  if (doc.committed === undefined) {
    doc.committed = null;
    doc.committed = (await call('base', { path: doc.path })).text;
  }
  return doc.committed;
}

const hunksOf = (doc) =>
  typeof doc.committed === 'string' && doc.model.getLineCount() < LINES_MAX
    ? diffLines(doc.committed.split('\n'), doc.model.getLinesContent())
    : [];

export const countsOf = (doc) =>
  (doc.hunks ?? []).reduce(
    (sum, { from, to, at, until }) => ({ added: sum.added + until - at, removed: sum.removed + to - from }),
    { added: 0, removed: 0 },
  );

function putBack(monaco, editor, doc, hunk) {
  const old = doc.committed.split('\n').slice(hunk.from, hunk.to);
  const { model } = doc;
  const last = model.getLineCount();
  let range;
  let text;
  if (hunk.until < last) {
    range = new monaco.Range(hunk.at + 1, 1, hunk.until + 1, 1);
    text = old.map((line) => `${line}\n`).join('');
  } else if (hunk.at > 0) {
    range = new monaco.Range(hunk.at, model.getLineMaxColumn(hunk.at), last, model.getLineMaxColumn(last));
    text = old.map((line) => `\n${line}`).join('');
  } else {
    range = model.getFullModelRange();
    text = old.join('\n');
  }
  editor.pushUndoStop();
  editor.executeEdits('delamain', [{ range, text }]);
  editor.pushUndoStop();
  seeSaved(doc);
}

const act = (name, words, run) => {
  const el = h('button', { type: 'button', class: 'ghost', title: words, 'aria-label': words }, icon(name));
  el.addEventListener('click', run);
  return el;
};

export function gutter(monaco, editor, { docNow, drawn }) {
  const marks = editor.createDecorationsCollection();
  const said = editor.createDecorationsCollection();
  let shown = null;
  let timer = 0;

  const shut = () => {
    shown?.zone.close();
    shown = null;
  };

  const draw = () => {
    const doc = docNow();
    if (!doc?.model || editor.getModel() !== doc.model) {
      marks.clear();
      return;
    }
    doc.hunks = hunksOf(doc);
    drawn();
    marks.set(
      doc.hunks.map((hunk) => {
        const kind = kindOfHunk(hunk);
        const first = Math.max(1, kind === 'removed' ? hunk.at : hunk.at + 1);
        return {
          range: new monaco.Range(first, 1, Math.max(first, hunk.until), 1),
          options: {
            linesDecorationsClassName: `ed-line ed-line-${kind}`,
            overviewRuler: {
              color: { id: RULER[kind] },
              position: monaco.editor.OverviewRulerLane.Left,
            },
          },
        };
      }),
    );
  };

  const read = async () => {
    const doc = docNow();
    if (doc?.model) {
      await readBase(doc).catch(() => null);
      draw();
    }
  };

  const show = async (spot) => {
    const doc = docNow();
    const hunk = doc.hunks[spot];
    shut();
    if (!hunk) {
      return;
    }
    const step = (by) => {
      const next = (spot + by + doc.hunks.length) % doc.hunks.length;
      editor.revealLineInCenterIfOutsideViewport(doc.hunks[next].at + 1);
      void show(next);
    };
    const back = h('button', { type: 'button', 'data-size': 'small' }, 'Put back');
    back.disabled = Boolean(doc.readOnly);
    back.addEventListener('click', () => {
      putBack(monaco, editor, doc, hunk);
      shut();
      editor.focus();
    });
    const old = doc.committed.split('\n').slice(hunk.from, hunk.to);
    const rows = await codeRows(monaco, old, doc.model.getLanguageId(), 'removed');
    const el = h(
      'div',
      { class: 'ed-hunk', role: 'group', 'aria-label': 'A change since the last commit' },
      h(
        'header',
        { class: 'ed-hunk-head' },
        h('b', {}, WORDS[kindOfHunk(hunk)]),
        h('span', {}, `${spot + 1} of ${doc.hunks.length} since the last commit`),
        back,
        act('back', 'Change before', () => step(-1)),
        act('next', 'Next change', () => step(1)),
        act('close', 'Close', shut),
      ),
      old.length > 0 ? rows : null,
    );
    shown = { spot, zone: zoneWidget(editor, Math.max(1, hunk.until), el, { gutter: true }) };
  };

  const blame = async () => {
    const doc = docNow();
    if (!settings().blame || !doc?.model) {
      said.clear();
      return;
    }
    const version = doc.model.getAlternativeVersionId();
    if (doc.blamed?.version !== version) {
      const answer = await call('blame', { path: doc.path, text: doc.model.getValue() }).catch(() => null);
      doc.blamed = { version, answer };
    }
    const line = editor.getPosition()?.lineNumber;
    const { answer } = doc.blamed;
    const sha = answer?.lines[line - 1];
    if (!sha || editor.getModel() !== doc.model) {
      said.clear();
      return;
    }
    const { who, at, says } = answer.commits[sha];
    const days = Math.floor((Date.now() - at) / DAY_MS);
    const when = days > 0 ? `${days} ${days === 1 ? 'day' : 'days'} ago` : 'today';
    const words = /^0+$/u.test(sha) ? 'Not committed yet' : `${who}, ${when} · ${says}`;
    const end = doc.model.getLineMaxColumn(line);
    said.set([
      {
        range: new monaco.Range(line, end, line, end),
        options: { after: { content: `    ${words}`, inlineClassName: 'ed-blame' }, showIfCollapsed: true },
      },
    ]);
  };

  let blaming = 0;
  const blameSoon = () => {
    clearTimeout(blaming);
    blaming = setTimeout(() => void blame(), WAIT_MS);
  };

  editor.onDidChangeModel(() => {
    shut();
    said.clear();
    void read();
    blameSoon();
  });
  editor.onDidChangeModelContent(() => {
    shut();
    clearTimeout(timer);
    timer = setTimeout(draw, WAIT_MS);
    said.clear();
    blameSoon();
  });
  editor.onDidChangeCursorPosition(blameSoon);
  editor.onMouseDown(({ target }) => {
    if (!target.element?.classList.contains('ed-line')) {
      return;
    }
    const line = target.position.lineNumber;
    const { hunks = [] } = docNow();
    const spot = hunks.findIndex((hunk) => line >= Math.max(1, hunk.at) && line <= Math.max(hunk.at + 1, hunk.until));
    if (shown?.spot === spot) {
      shut();
    } else {
      void show(spot);
    }
  });
  onDocs((what, doc) => {
    if (doc === docNow() && ['saved', 'reread', 'settled'].includes(what)) {
      doc.committed = undefined;
      void read();
    }
  });

  return {
    blame: blameSoon,
    next: () => {
      const { hunks = [] } = docNow();
      const line = editor.getPosition()?.lineNumber ?? 1;
      const after = hunks.findIndex((hunk) => hunk.at + 1 > line);
      if (hunks.length > 0) {
        const spot = after === -1 ? 0 : after;
        editor.setPosition({ lineNumber: Math.max(1, hunks[spot].at + 1), column: 1 });
        editor.revealLineInCenter(Math.max(1, hunks[spot].at + 1));
        void show(spot);
      }
    },
  };
}
