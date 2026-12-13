// A paused run, on the demo repo after the owner paused it (`../demo.mjs`, scene `paused`): where the pause shows,
// the graph that fits again on 0, and Resume. Resume is only shown: the story then moves the demo repo to the run
// that goes on, so no agent runs. The shape of a step is in `idea-to-merge.mjs`.
import { FEATURE } from '../demo.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
const resume = '.feature-head button:has-text("Resume")';

export default {
  id: 'paused',
  order: 31,
  category: 'run',
  story: 'Resume a paused run',
  about: 'The owner paused the run. The agents at work finish their step, and Resume lets the run go on.',
  scene: 'paused',
  start: 'map',
  steps: [
    {
      id: 'lane',
      action: 'The owner paused the run',
      caption: 'The lane says that the run is paused, and by whom.',
      anchors: { chip: `${lane} .chip[data-tone="grey"]`, tickets: `${lane} .mini[data-n="13"]` },
      notes: [
        { on: 'chip', text: 'Paused by the owner. An automatic pause names the usage limit instead.' },
        { on: 'tickets', text: 'The agents at work finish their step. No new step starts.' },
      ],
    },
    {
      id: 'feature',
      action: 'opens the feature',
      go: ({ open }) => open(`feature/${FEATURE}`),
      settle: resume,
      clip: true,
      caption: 'The head of the feature: Resume takes the place of Pause.',
      anchors: { chip: '.feature-head .chip[data-tone="grey"]', resume },
      notes: [
        { on: 'chip', text: 'The pause, and how long the run has been live.' },
        { on: 'resume', text: 'Removes the pause. The run starts the next steps.' },
      ],
    },
    {
      id: 'moved',
      action: 'drags the graph to the side',
      go: async ({ page }) => {
        const box = await page.locator('.canvas').boundingBox();
        await page.mouse.move(box.x + 120, box.y + box.height - 80);
        await page.mouse.down();
        await page.mouse.move(box.x + 420, box.y + box.height - 20, { steps: 12 });
        await page.mouse.up();
      },
      clip: true,
      caption: 'A drag moves the graph. Ctrl and the wheel zoom it.',
      anchors: { graph: '.canvas .stage' },
      notes: [{ on: 'graph', text: 'The graph keeps its place and zoom while the owner stays on the feature.' }],
    },
    {
      id: 'fit',
      action: 'presses 0',
      go: ({ keys }) => keys('0'),
      clip: true,
      caption: '0 fits the graph to the view again.',
      anchors: { graph: '.canvas .stage' },
      notes: [{ on: 'graph', text: 'The whole width of the graph, at most at full size.' }],
    },
    {
      id: 'command',
      action: 'types "resume" in the command box',
      trigger: '#command',
      go: async ({ tap, type }) => {
        await tap('#command');
        await type('dialog[open] input', 'resume');
      },
      settle: '[data-id^="resume:"]',
      clip: true,
      caption: 'The same Resume from the keyboard.',
      anchors: { resume: '[data-id^="resume:"]' },
      notes: [{ on: 'resume', text: 'Resume run p12: the run of feature #12.' }],
    },
    {
      id: 'resumed',
      action: 'presses Enter',
      trigger: '[data-id^="resume:"]',
      go: async ({ page, press, scene }) => {
        await press('[data-id^="resume:"]');
        await page.keyboard.press('Escape');
        await scene('running');
      },
      settle: '.feature-head details.menu',
      clip: true,
      caption: 'The run goes on, and Pause is back in the head.',
      anchors: { pause: '.feature-head details.menu summary', node: '.feature :is(.node, .mini)[data-n="13"]' },
      notes: [
        { on: 'pause', text: 'Pause stops the run again, now or after the steps at work.' },
        { on: 'node', text: 'The agents carry on with the round.' },
      ],
    },
  ],
};
