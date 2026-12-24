export const APPROVAL = { date: '15 December 2026', ticket: '#402' };

export const BASELINE = { radius: 0, shadow: 0, fontSize: 0, space: 0, colour: 0, border: 0 };

export const KEPT = [
  {
    selector: '.ae-ctxbar',
    file: 'views/agents/agent-editor.css',
    view: 'Agents · agent editor',
    why: 'The context bar has one part per kind of context, each its own colour; `.progress` has one fill.',
  },
  {
    selector: '.pu-tag',
    file: 'views/plan/plan-frame.css',
    view: 'Plan · swipe of two mockups',
    why: 'Names the version at each end of the swipe and the side it is on: a caption of the swipe, not a state.',
  },
  {
    selector: '.gd-charts .track .dot',
    file: 'views/guide/guide.css',
    view: 'Guide · measured charts',
    why: 'A mark of a chart follows the chart rules (thin marks, their own sizes), not the shapes of the shell.',
  },
];
