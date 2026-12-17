import { storyBar, storyListOf } from './codebase-lens.mjs';
import { h } from '../../shell/dom.mjs';
import { stepChip, storyChip } from './codebase-draft.mjs';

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

function stepItem(step, mark) {
  return h(
    'li',
    { class: step.clear ? 'cb-step' : 'cb-step unclear', value: String(step.n) },
    h('p', {}, step.text, mark ? ' ' : null, stepChip(mark)),
    h('p', { class: 'cb-where' }, [step.part, step.file].filter(Boolean).join(' · ')),
    step.name ? h('p', { class: 'cb-where' }, `Through ${step.name}`) : null,
    step.unclear ? h('p', { class: 'cb-unclear' }, step.unclear) : null,
    frameOf(step),
  );
}

function removedItem(story) {
  return h(
    'li',
    { class: 'cb-removed' },
    h('p', {}, h('s', {}, story.name), ' ', storyChip('removed')),
    h('p', { class: 'cb-where' }, story.text),
  );
}

export function storyPanel(snapshot, { hover, pick, draft = null }) {
  const stories = storyListOf(snapshot);
  const bar = h(
    'section',
    { class: 'cb-story-bar', 'aria-label': 'Stories summary', hidden: true },
    storyBar(snapshot),
  );
  const list = h('aside', { class: 'cb-side', 'aria-label': 'Stories', hidden: true });
  const marks = draft?.changes.stories ?? null;
  const moved = (story) => ['new', 'changed'].includes(marks?.[story.id]?.mark);
  const item = (story, traced) => {
    const mark = marks?.[story.id] ?? null;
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
      h('div', { class: 'cb-story-name' }, name, storyChip(mark?.mark)),
      story.hasPath ? null : h('p', { class: 'cb-unclear' }, 'No path in the code'),
      traced ? h('p', { class: 'cb-where' }, story.text) : null,
      traced && story.hasPath
        ? h('ol', { class: 'cb-steps' }, ...story.steps.map((step, at) => stepItem(step, mark?.steps[at])))
        : null,
    );
  };
  let drawn = null;
  const show = (on, id, beside = true) => {
    bar.hidden = !on;
    list.hidden = !on;
    const key = `${id ?? ''}\n${beside}`;
    if (on && drawn !== key) {
      drawn = key;
      list.replaceChildren(
        h('h2', {}, 'Stories'),
        ...(beside && draft ? [draft.box] : []),
        h(
          'ul',
          { class: 'cb-stories' },
          ...stories.filter((story) => moved(story)).map((story) => item(story, story.id === id)),
          ...(draft?.changes.removed ?? []).map(removedItem),
          ...stories.filter((story) => !moved(story)).map((story) => item(story, story.id === id)),
        ),
      );
    }
  };
  return { bar, list, show };
}
