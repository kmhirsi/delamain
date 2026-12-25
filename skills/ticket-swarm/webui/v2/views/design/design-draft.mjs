import { h } from '../../shell/dom.mjs';
import { doneItems } from '../../shell/draft-done.mjs';
import { acceptedOn, actingOn, draftAct, draftOn, onDrafts } from '../../shell/drafts.mjs';
import { failureOf } from '../../shell/failure.mjs';

const MARKS = { new: ['green', 'New'], changed: ['blue', 'Changed'] };
const seen = { capture: async () => {}, hrefOf: () => null, redraw: () => {}, running: () => false };
const capture = { id: null, state: null, error: '' };
let box = null;

const chip = (tone, text) => h('span', { class: 'chip', 'data-tone': tone }, text);

function stepRow(step) {
  const mark = MARKS[step.mark];
  return h(
    'li',
    { 'data-mark': step.mark },
    h('b', {}, step.action || step.id || 'A step'),
    mark ? chip(...mark) : null,
    step.caption ? h('p', {}, step.caption) : null,
  );
}

const goneRow = (step) =>
  h('li', { 'data-mark': 'removed' }, h('s', {}, step.action || step.id), chip('red', 'Removed'));

export function storyItems(story, files) {
  if (!story) {
    return [
      h(
        'p',
        { class: 'banner', 'data-size': 'line', 'data-tone': 'amber', role: 'note' },
        `${files.map((file) => file.path).join(' and ')} does not read as a story. Look at it in the chat before you accept.`,
      ),
    ];
  }
  return [
    h('h3', {}, story.story || story.id || 'A story', story.fresh ? chip('green', 'New story') : null),
    story.about ? h('p', { class: 'dz-draft-about' }, story.about) : null,
    h('ol', { class: 'dz-draft-steps', 'aria-label': 'Steps of the drafted story' }, ...story.steps.map(stepRow)),
    story.removed.length > 0
      ? h('ul', { class: 'dz-draft-steps', 'aria-label': 'Steps the draft removes' }, ...story.removed.map(goneRow))
      : null,
  ].filter(Boolean);
}

function openItems(draft) {
  const acting = actingOn(draft.id);
  const button = (act, label, cls) => {
    const el = h(
      'button',
      { type: 'button', class: cls, 'data-draft': act, disabled: acting !== null },
      acting === act ? `${label}…` : label,
    );
    el.addEventListener('click', () => void draftAct(act, draft.id));
    return el;
  };
  const story = draft.preview?.story ?? null;
  const href = story?.id && !story.fresh ? seen.hrefOf(story.id) : null;
  return [
    h('p', { class: 'banner', 'data-tone': 'blue', role: 'status' }, `Draft: ${draft.title}`),
    ...storyItems(story, draft.files),
    href ? h('a', { href, class: 'dz-draft-link' }, 'Show the story as it is now') : null,
    h(
      'p',
      { class: 'dz-draft-hint' },
      'Nothing is written until you accept. The map draws it after a capture. Reply in the chat to change it.',
    ),
    h('div', { class: 'dz-draft-acts' }, button('accept', 'Accept', 'primary'), button('discard', 'Discard', '')),
  ].filter(Boolean);
}

const RUN_WORDS = {
  asked: 'Starting the capture…',
  started: 'The capture runs',
  running: 'The capture runs',
  done: 'Capture again',
};

const BUSY = new Set(['asked', 'started', 'running']);

function overItems(story) {
  const href = story?.id ? seen.hrefOf(story.id) : null;
  return [
    h(
      'p',
      { class: 'dz-draft-hint', role: 'status' },
      'The capture is over. The map shows the journey as it was walked.',
    ),
    href ? h('a', { href, class: 'dz-draft-link' }, 'Show the journey') : null,
  ].filter(Boolean);
}

export function captureStage(state, live) {
  if (state === 'started' && live) {
    return 'running';
  }
  return state === 'running' && !live ? 'done' : state;
}

function acceptedItems(draft) {
  const story = draft.preview?.story ?? null;
  const mine = capture.id === draft.id ? capture : { state: null, error: '' };
  const run = h(
    'button',
    { type: 'button', class: 'primary', 'data-act': 'capture-draft', disabled: BUSY.has(mine.state) || !story?.id },
    RUN_WORDS[mine.state] ?? 'Capture this journey',
  );
  run.addEventListener('click', async () => {
    Object.assign(capture, { id: draft.id, state: 'asked', error: '' });
    paint();
    try {
      await seen.capture([story.id]);
      capture.state = 'started';
    } catch (error) {
      Object.assign(capture, { state: null, error: failureOf(error) });
    }
    paint();
    seen.redraw();
  });
  return [
    ...doneItems(draft, { after: 'The map draws the story after a capture walks it.' }),
    mine.error
      ? h(
          'p',
          { class: 'banner', 'data-size': 'line', 'data-tone': 'red', role: 'alert' },
          `Could not start the capture: ${mine.error}`,
        )
      : null,
    ...(mine.state === 'done' ? overItems(story) : []),
    h('div', { class: 'dz-draft-acts' }, run),
  ].filter(Boolean);
}

function paint() {
  if (!box) {
    return;
  }
  const open = draftOn('design');
  const done = open ? null : acceptedOn('design');
  box.hidden = !open && !done;
  box.dataset.state = open ? 'open' : 'accepted';
  box.replaceChildren(...(open ? openItems(open) : done ? acceptedItems(done) : []));
}

export function seeDraft() {
  const next = captureStage(capture.state, seen.running());
  const run = box?.querySelector('[data-act="capture-draft"]');
  const done = acceptedOn('design');
  if (next === capture.state || done?.id !== capture.id || !run) {
    return;
  }
  capture.state = next;
  run.textContent = RUN_WORDS[next];
  run.disabled = BUSY.has(next);
  if (next === 'done') {
    run.parentElement.before(...overItems(done.preview?.story));
  }
}

export function draftBox({ capture: run, hrefOf, redraw, running }) {
  Object.assign(seen, { capture: run, hrefOf, redraw, running });
  if (!box) {
    box = h('aside', { class: 'dz-draft kit-float', 'aria-label': 'Draft from the chat', hidden: true });
    onDrafts(paint);
  }
  paint();
  return box;
}
