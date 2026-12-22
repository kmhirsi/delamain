import { storyBar, storyListOf } from './codebase-lens.mjs';
import { hashOf } from './codebase-focus.mjs';
import { boxHead } from '../../shell/canvas-kit.mjs';
import { h, icon } from '../../shell/dom.mjs';
import { stepChip, storyChip } from './codebase-draft.mjs';

function frameOf(step) {
  return step.frame ? h('p', { class: 'cb-frame', title: 'What the user sees' }, icon('eye'), step.frame) : null;
}

function stepItem(step, mark) {
  return h(
    'li',
    { class: step.clear ? 'cb-step' : 'cb-step unclear', value: String(step.n) },
    h('p', {}, step.text, mark ? ' ' : null, stepChip(mark)),
    h(
      'p',
      { class: 'cb-where', title: [step.file, step.note].filter(Boolean).join('\n') },
      [step.part, step.file?.split('/').at(-1), step.note ? 'plumbing' : null].filter(Boolean).join(' · '),
    ),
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

export function storyItems(snapshot, { story: id, hover, pick, draft = null, query }) {
  const stories = storyListOf(snapshot);
  const marks = draft?.changes.stories ?? null;
  const moved = (story) => ['new', 'changed'].includes(marks?.[story.id]?.mark);
  const stepsOf = (story) =>
    h('ol', { class: 'cb-steps' }, ...story.steps.map((step, at) => stepItem(step, marks?.[story.id]?.steps[at])));
  const picked = stories.find((story) => story.id === id);
  if (picked && !draft) {
    return [
      boxHead(picked.name, {
        mark: 'stories',
        tag: picked.surface,
        href: hashOf(null, { ...query, story: null }),
        off: 'Every story (Esc)',
      }),
      h('p', { class: 'cb-say' }, picked.text),
      picked.hasPath ? stepsOf(picked) : h('p', { class: 'cb-unclear' }, 'No path in the code'),
    ];
  }
  const item = (story) => {
    const traced = story.id === id;
    const mark = marks?.[story.id] ?? null;
    const name = h('button', { type: 'button', class: 'toggle', 'aria-pressed': String(traced) }, story.name);
    name.addEventListener('click', () => pick(story.id));
    for (const [type, to] of [
      ['pointerenter', story.id],
      ['focus', story.id],
      ['pointerleave', null],
      ['blur', null],
    ]) {
      name.addEventListener(type, () => hover(to));
    }
    return h(
      'li',
      {},
      h('div', { class: 'cb-story-name' }, name, storyChip(mark?.mark)),
      story.hasPath ? null : h('p', { class: 'cb-unclear' }, 'No path in the code'),
      story.hasPath && !story.clear && !traced
        ? h('p', { class: 'cb-unclear' }, story.steps.find((step) => step.unclear)?.unclear)
        : null,
      traced ? h('p', { class: 'cb-where' }, story.text) : null,
      traced && story.hasPath ? stepsOf(story) : null,
    );
  };
  const rank = (story) => (moved(story) ? 0 : !story.hasPath || !story.clear ? 1 : 2);
  const ordered = stories.toSorted((a, b) => rank(a) - rank(b));
  const changed = ordered.filter(moved);
  return [
    boxHead('Stories', { mark: 'stories', href: hashOf(null, { ...query, look: null }), off: 'Close' }),
    h('p', { class: 'cb-say' }, storyBar(snapshot)),
    h(
      'ul',
      { class: 'cb-stories' },
      ...changed.map(item),
      ...(draft?.changes.removed ?? []).map(removedItem),
      ...ordered.filter((story) => !moved(story)).map(item),
    ),
  ];
}
