// The DOM of the Stories lens (SPEC 5.10): the bar with its counts, and the list of the stories at the right, the
// traced one with its steps and frames.
import { storyBar, storyListOf } from './codebase-lens.mjs';
import { h } from '../../shell/dom.mjs';

/** The frame of a step: a drawn placeholder with its caption, or the note of a plumbing step. */
function frameOf(step) {
  if (step.note) {
    return h('p', { class: 'cb-no-frame' }, step.note);
  }
  return step.frame
    ? h(
        'figure',
        { class: 'cb-frame' },
        h('div', { class: 'cb-frame-art', 'aria-hidden': 'true' }),
        h('figcaption', {}, step.frame),
      )
    : null;
}

function stepItem(step) {
  return h(
    'li',
    { class: step.clear ? 'cb-step' : 'cb-step unclear', value: String(step.n) },
    h('p', {}, step.text),
    h('p', { class: 'cb-where' }, [step.part, step.file].filter(Boolean).join(' · ')),
    step.name ? h('p', { class: 'cb-where' }, `Through ${step.name}`) : null,
    step.unclear ? h('p', { class: 'cb-unclear' }, step.unclear) : null,
    frameOf(step),
  );
}

/**
 * The bar and the list of the Stories lens.
 * @param {object} snapshot the answer of `GET /codebase`
 * @param {{ hover: (id: string | null) => void, pick: (id: string) => void }} acts
 * @returns {{ bar: HTMLElement, list: HTMLElement, show: (on: boolean, story: string | null) => void }}
 */
export function storyPanel(snapshot, { hover, pick }) {
  const stories = storyListOf(snapshot);
  const bar = h(
    'section',
    { class: 'cb-story-bar', 'aria-label': 'Stories summary', hidden: true },
    storyBar(snapshot),
  );
  const list = h('aside', { class: 'cb-side', 'aria-label': 'Stories', hidden: true });
  const item = (story, traced) => {
    const name = h('button', { type: 'button', class: 'toggle', 'aria-pressed': String(traced) }, story.name);
    name.addEventListener('click', () => pick(story.id));
    for (const [type, id] of [
      ['pointerenter', story.id],
      ['focus', story.id],
      ['pointerleave', null],
      ['blur', null],
    ]) {
      name.addEventListener(type, () => hover(id));
    }
    return h(
      'li',
      {},
      name,
      story.hasPath ? null : h('p', { class: 'cb-unclear' }, 'No path in the code'),
      traced ? h('p', { class: 'cb-where' }, story.text) : null,
      traced && story.hasPath ? h('ol', { class: 'cb-steps' }, ...story.steps.map(stepItem)) : null,
    );
  };
  let drawn = null;
  const show = (on, id) => {
    bar.hidden = !on;
    list.hidden = !on;
    if (on && drawn !== (id ?? '')) {
      drawn = id ?? '';
      list.replaceChildren(
        h('h2', {}, 'Stories'),
        h('ul', { class: 'cb-stories' }, ...stories.map((story) => item(story, story.id === id))),
      );
    }
  };
  return { bar, list, show };
}
