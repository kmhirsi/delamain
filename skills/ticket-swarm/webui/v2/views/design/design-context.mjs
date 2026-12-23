const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function designContext(focus, map) {
  const names = new Map(map.places.map((one) => [one.id, one.name]));
  const story = map.stories.find((one) => one.id === focus.story) ?? null;
  const step = story?.steps[focus.step] ?? null;
  const spot = focus.place ? (names.get(focus.place) ?? focus.place) : null;
  const storyName = story ? (story.story ?? story.id) : null;
  const where = step ? (names.get(step.place) ?? step.place) : spot;
  let title = 'UX: the journey map';
  if (step) {
    title = `UX: ${storyName}, step ${focus.step + 1}`;
  } else if (spot) {
    title = `UX: ${spot}`;
  }
  return {
    title,
    items: [
      {
        id: 'map',
        icon: 'stories',
        label: 'The journey map',
        detail: `${plural(map.places.length, 'place', 'places')}, ${plural(map.stories.length, 'journey', 'journeys')}`,
        lines: [
          `The map has ${plural(map.places.length, 'place', 'places')} and ${plural(map.stories.length, 'journey', 'journeys')}.`,
        ],
      },
      {
        id: 'story',
        icon: 'stories',
        label: 'The selected journey',
        detail: storyName ?? 'No journey selected',
        lines: story
          ? [`The owner looks at the journey ${storyName}, which has ${plural(story.steps.length, 'step', 'steps')}.`]
          : [],
      },
      {
        id: 'step',
        icon: 'eye',
        label: 'The selected step',
        detail: step ? `Step ${focus.step + 1}` : 'No step selected',
        lines: step
          ? [
              `Step ${focus.step + 1} of ${story.steps.length}: ${step.action}`,
              `The step happens at the place ${where}.`,
              step.caption ? `Caption of the step: ${step.caption}` : null,
              step.state && step.state !== 'walked' ? `State of the step: ${step.state}` : null,
            ].filter(Boolean)
          : [],
      },
      {
        id: 'place',
        icon: 'compass',
        label: 'The selected place',
        detail: where ?? 'No place selected',
        lines: where ? [`The owner looks at the place ${where} on the UX map.`] : [],
      },
    ],
  };
}
