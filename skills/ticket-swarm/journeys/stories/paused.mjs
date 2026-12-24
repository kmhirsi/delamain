import { FEATURE } from '../demo.mjs';
import { HEAD, OPEN, ROW, card, menu } from '../marks.mjs';

const resume = `${HEAD} button:has-text("Resume")`;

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
      caption: 'The feature no longer moves: its line is still, and says that it is paused.',
      anchors: { row: ROW, count: `${ROW} .ex-count` },
      notes: [{ on: 'count', text: 'Paused by the owner. An automatic pause names the usage limit instead.' }],
    },
    {
      id: 'feature',
      action: 'opens the feature',
      go: ({ open }) => open(`feature/${FEATURE}`),
      settle: resume,
      clip: true,
      caption: 'The head of the feature: Resume takes the place of Pause.',
      anchors: { state: `${HEAD} .ex-state`, resume },
      notes: [
        { on: 'state', text: 'The agents at work finish their step. No new step starts.' },
        { on: 'resume', text: 'Removes the pause. The run starts the next steps.' },
      ],
    },
    {
      id: 'moved',
      action: 'drags the tickets to the side',
      go: async ({ page }) => {
        const box = await page.locator('.ex-canvas').boundingBox();
        await page.mouse.move(box.x + 120, box.y + box.height - 80);
        await page.mouse.down();
        await page.mouse.move(box.x + 420, box.y + box.height - 20, { steps: 12 });
        await page.mouse.up();
      },
      clip: true,
      caption: 'A drag or the wheel moves the tickets. A pinch out goes back to every feature.',
      anchors: { graph: OPEN },
      notes: [{ on: 'graph', text: 'The tickets keep their place while the owner stays on the feature.' }],
    },
    {
      id: 'fit',
      action: 'presses 0',
      go: ({ keys }) => keys('0'),
      clip: true,
      caption: '0 puts the tickets back in the middle.',
      anchors: { graph: OPEN },
      notes: [{ on: 'graph', text: 'The whole width of the feature, at most at full size.' }],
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
      settle: menu('Pause'),
      clip: true,
      caption: 'The run goes on, and Pause is back in the head.',
      anchors: { pause: menu('Pause'), node: card(13) },
      notes: [
        { on: 'pause', text: 'Pause stops the run again, now or after the steps at work.' },
        { on: 'node', text: 'The agents carry on with the round.' },
      ],
    },
  ],
};
