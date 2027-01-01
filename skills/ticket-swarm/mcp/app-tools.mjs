import { spawnSync } from 'node:child_process';
const WAIT_MS = 120e3;

export const LOOKED = ['codebase', 'design', 'ui', 'map'];
export const ABOUT_MAX = 200;
export const LOOK = 'look';
export const GO = 'go';
export const APP_TOOLS = [LOOK, GO];

const VIEW = {
  enum: LOOKED,
  description: 'codebase is Architecture, design is UX, ui is UI, map is Execution.',
};
const ABOUT = {
  type: 'string',
  description:
    'One name. On codebase: a file ("terminal-host.mjs" or its path), an area, a part, or the id of a finding. On design: the name of a story. On ui: a section, such as "Colour". On map: the number of a ticket or a feature, such as "#412".',
};

export const APP_SPECS = [
  {
    name: LOOK,
    description:
      'Ask one view of the Web UI about one thing, in place of reading its files. A file: what it does, what uses it, what it uses and its findings. An area or a part: its files, its links and its findings. A story: its steps. A ticket: its state, what it waits for and the findings of its last round. A few hundred tokens at most.',
    inputSchema: { type: 'object', required: ['view', 'about'], properties: { view: VIEW, about: ABOUT } },
  },
  {
    name: GO,
    description:
      'Take the owner to one exact place of the Web UI. The page rings it and offers the way back. When the owner asked to see it, the page moves at once; else they get a card with Show it.',
    inputSchema: {
      type: 'object',
      required: ['view', 'about', 'asked'],
      properties: {
        view: VIEW,
        about: ABOUT,
        asked: {
          type: 'boolean',
          description: 'true only when the last message of the owner asks to be shown or taken there.',
        },
      },
    },
  },
];

const NOT_READ = 'The view could not be read. Read the files instead.';

function askCommand(args, { argv, spawn }) {
  const [root, , command] = argv;
  if (!command) {
    return { ok: false, text: NOT_READ };
  }
  const run = spawn(process.execPath, [command, `--root=${root}`], {
    cwd: root,
    encoding: 'utf8',
    input: JSON.stringify({ view: args?.view, about: args?.about }),
    timeout: WAIT_MS,
    windowsHide: true,
  });
  try {
    return JSON.parse(run.stdout);
  } catch {
    return { ok: false, text: NOT_READ };
  }
}

export function runApp(tool, args, { argv = process.argv.slice(2), spawn = spawnSync } = {}) {
  const found = askCommand(args, { argv, spawn });
  if (!found.ok || tool === LOOK) {
    return { isError: !found.ok, text: found.text };
  }
  const where = found.place.trail.join(' › ');
  return {
    isError: false,
    text:
      args.asked === true
        ? `The page opens ${found.place.name} (${where}) for the owner. Say in one sentence what they see there.`
        : `The owner gets a card that opens ${found.place.name} (${where}). Go on with your answer.`,
  };
}
