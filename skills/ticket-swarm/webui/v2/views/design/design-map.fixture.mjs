// A small map of the journeys for the tests of the Design view: a loop Map -> Plan -> Session -> Map, a panel over
// the Map, and a way of the shell.
const use = (story, step, label, shell = false) => ({ story, step, label, shell });

const step = (id, place, hops, here = []) => ({
  id,
  action: `does ${id}`,
  caption: `The ${id} caption.`,
  shot: `${id}.png`,
  place,
  hops,
  here,
});

export const MAP = {
  categories: [
    { id: 'build', name: 'Build a feature' },
    { id: 'around', name: 'Get around' },
  ],
  stories: [
    {
      id: 'loop',
      story: 'Shape a draft',
      about: 'From an idea to tickets.',
      category: 'build',
      screen: 'desktop',
      steps: [
        step('start', 'map', []),
        step('idea', 'plan', ['map>plan'], ['Title']),
        step('grill', 'session', ['plan>session']),
        step('done', 'map', ['session>map']),
      ],
    },
    {
      id: 'peek',
      story: 'Read a ticket',
      about: 'What an agent did.',
      category: 'around',
      screen: 'desktop',
      steps: [step('open', 'ticket', ['map>ticket'], ['Retry'])],
    },
  ],
  places: [
    { id: 'map', name: 'Map', kind: 'view', shot: 'loop/start.png', actions: [], features: [] },
    { id: 'plan', name: 'Plan', kind: 'view', shot: 'loop/idea.png', actions: ['Title'], features: [] },
    { id: 'session', name: 'Plan session', kind: 'view', shot: 'loop/grill.png', actions: [], features: [] },
    { id: 'ticket', name: 'Ticket inspector', kind: 'panel', shot: 'peek/open.png', actions: ['Retry'], features: [] },
  ],
  edges: [
    {
      key: 'map>plan',
      from: 'map',
      to: 'plan',
      uses: [use('loop', 'idea', 'New feature', true), use('peek', 'open', 'g then p', true)],
      shell: true,
    },
    { key: 'plan>session', from: 'plan', to: 'session', uses: [use('loop', 'grill', 'Start')], shell: false },
    { key: 'session>map', from: 'session', to: 'map', uses: [use('loop', 'done', 'Create tickets')], shell: false },
    { key: 'map>ticket', from: 'map', to: 'ticket', uses: [use('peek', 'open', '#12')], shell: false },
  ],
  shell: [],
};
