// The approved exceptions to the UI rules (SPEC 5.15): what the owner accepted to keep when #402 closed. The
// Exceptions section of the UI view shows them; `ui-rules.test.mjs` holds them (a count over its baseline fails, and
// each kept piece must still be in a stylesheet, or it leaves this list).

/** When and where the owner approved them. */
export const APPROVAL = { date: '15 December 2026', ticket: '#402' };

/**
 * The count of each kind of the ratchet that is written by hand and approved. It may only go down: a new hand-written
 * value fails the test, and a count under it asks for it to be lowered here.
 */
export const BASELINE = { radius: 79, shadow: 20, fontSize: 59, offGrid: 408, colour: 22, border: 40 };

/**
 * The pieces a view keeps of its own in place of a shell class: `{ selector, file, view, why }`. Each selector must
 * be a rule of `file` (under `webui/v2`).
 */
export const KEPT = [
  {
    selector: '.ae-ctxbar',
    file: 'views/agents/agent-editor.css',
    view: 'Agents · agent editor',
    why: 'The context bar has one part per kind of context, each its own colour; `.progress` has one fill.',
  },
  {
    selector: '.ac-ask-box',
    file: 'views/agents/agent-editor.css',
    view: 'Agents · assistant',
    why: 'The question box of the assistant holds its listening orb beside the text, which `.field` does not.',
  },
  {
    selector: '.pflow .loop',
    file: 'views/agents/pipeline.css',
    view: 'Agents · pipeline',
    why: 'The name of a loop sits on the line of the loop, in its tone, where the layout of the flow puts it.',
  },
  {
    selector: '.pflow .pland',
    file: 'views/agents/pipeline.css',
    view: 'Agents · pipeline',
    why: 'The landing at the end of the pipeline is a node of the flow, placed by its layout, not a chip.',
  },
  {
    selector: '.pu-tag',
    file: 'views/plan/plan-frame.css',
    view: 'Plan · swipe of two mockups',
    why: 'Names the version at each end of the swipe and the side it is on: a caption of the swipe, not a state.',
  },
  {
    selector: '.track .dot',
    file: 'views/insights/insights.css',
    view: 'Insights · charts',
    why: 'A mark of a chart follows the chart rules (thin marks, their own sizes), not the shapes of the shell.',
  },
];
