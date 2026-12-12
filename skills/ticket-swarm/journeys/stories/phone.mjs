// The app on a phone, on the demo repo while its feature runs (`../demo.mjs`, scene `tour`): below 900 px the
// activity bar is at the bottom with the Inbox first, the Map is a list of lane heads, and the inspector is a
// full sheet (`../../webui/v2/shell/phone.css`, SPEC section 9). The shape of a step is in `idea-to-merge.mjs`; the
// screen of a story is in `../capture.mjs` (`contextOf`).
import { FEATURE } from '../demo.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
const insp = '#inspector';
const tab = (name) => `nav.activity a[href="#${name}"]`;

export default {
  id: 'phone',
  order: 21,
  category: 'around',
  story: 'The app on a phone',
  about: 'The same app on a narrow screen: the tabs at the bottom, the Map as a list, the inspector as a sheet.',
  scene: 'tour',
  start: 'map',
  viewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  steps: [
    {
      id: 'map',
      action: 'The owner opens the app on a phone',
      caption: 'The Map on a phone: the lane heads as a list. A lane opens its graph.',
      anchors: {
        lane: `${lane} .lane-head`,
        tabs: 'nav.activity',
        inbox: tab('inbox'),
        plan: tab('plan'),
        command: '#command',
        status: 'footer',
      },
      notes: [
        { on: 'lane', text: 'A feature: its name, its state and its tickets. The graph waits for a tap.' },
        { on: 'tabs', text: 'The activity bar is at the bottom.' },
        { on: 'inbox', text: 'The Inbox is the first tab, with its count: the title bar has no bell here.' },
        { on: 'plan', text: 'Plan has a tab of its own, beside New feature.' },
        { on: 'command', text: 'The command box takes the room of the bell and the repo name.' },
        { on: 'status', text: 'The status bar keeps what needs the owner and the last event.' },
      ],
    },
    {
      id: 'feature',
      action: 'taps the name of the feature',
      trigger: `${lane} a.lane-title`,
      go: ({ tap }) => tap(`${lane} a.lane-title`),
      settle: '.mini[data-n="13"]',
      clip: true,
      caption: 'The Feature view on a phone: the head wraps, the graph fills the screen.',
      anchors: { head: '.feature-head', graph: '.mini[data-n="14"]', hive: '.hive' },
      notes: [
        { on: 'head', text: 'The name, the run and its controls, on lines of their own.' },
        { on: 'graph', text: 'The graph fits the width: the tickets are mini nodes. A tap opens one.' },
        { on: 'hive', text: 'The slots of the run wrap on a narrow screen.' },
      ],
    },
    {
      id: 'ticket',
      action: 'taps the ticket in review',
      trigger: '.mini[data-n="14"]',
      lands: insp,
      go: ({ tap }) => tap('.mini[data-n="14"]'),
      settle: `${insp}:not([hidden]) .insp-head`,
      clip: true,
      caption: 'The inspector is a full sheet between the title bar and the tabs.',
      anchors: { tabs: `${insp} .tabs`, state: `${insp} .insp-state`, close: `${insp} [data-act="close"]` },
      notes: [
        { on: 'tabs', text: 'The tabs of the ticket are at the top of the sheet.' },
        { on: 'state', text: 'The state of the ticket, and below it the ladder and the rounds.' },
        { on: 'close', text: 'Close goes back to the graph: there is no Esc on a phone.' },
      ],
    },
    {
      id: 'back',
      action: 'taps Close',
      trigger: `${insp} [data-act="close"]`,
      go: ({ tap }) => tap(`${insp} [data-act="close"]`),
      settle: '.mini[data-n="13"]',
      clip: true,
      caption: 'The graph again.',
      anchors: { back: '.feature-head a[href="#map"]' },
      notes: [{ on: 'back', text: 'Back to the Map, or any tab below.' }],
    },
    {
      id: 'inbox',
      action: 'taps the Inbox tab',
      trigger: tab('inbox'),
      go: ({ tap }) => tap(tab('inbox')),
      settle: '[data-answer="A"]',
      clip: true,
      caption: 'The Inbox on a phone: the item and its answers, one under the other.',
      anchors: { row: '.inbox-row', answers: '[data-answer="A"]', current: `${tab('inbox')}[aria-current]` },
      notes: [
        { on: 'row', text: 'What an agent asks, with the time left before its default.' },
        { on: 'answers', text: 'An answer is one tap.' },
        { on: 'current', text: 'The tab of the view is marked on its top edge.' },
      ],
    },
    {
      id: 'command',
      action: 'taps the command box',
      trigger: '#command',
      lands: 'dialog[open]',
      go: ({ tap }) => tap('#command'),
      settle: 'dialog[open]',
      clip: true,
      caption: 'The command box on a phone: any ticket, any view, any command, with no keyboard shortcut.',
      anchors: { palette: 'dialog[open]', views: '[data-id="view:insights"]' },
      notes: [
        { on: 'palette', text: 'Type a ticket number, a title, or the name of a command.' },
        { on: 'views', text: 'Every view by name, and the commands of the run.' },
      ],
    },
  ],
};
