import { recordArchitecture } from '../health/architecture-record.mjs';
import { checkoutOf } from '../health/architecture/checkout.mjs';
import { ABOUT_MAX, findPlace, LOOKED } from './app-places.mjs';

export const LOOK = 'look';
export const GO = 'go';
export const APP_TOOLS = [LOOK, GO];

const VIEW = {
  enum: LOOKED,
  description: 'codebase is Architecture, design is UX, ui is UI.',
};
const ABOUT = {
  type: 'string',
  description:
    'One name. On codebase: a file ("terminal-host.mjs" or its path), an area, a part, or the id of a finding. On design: the name of a story. On ui: a section, such as "Colour".',
};

export const APP_SPECS = [
  {
    name: LOOK,
    description:
      'Ask one view of the Web UI about one thing, in place of reading its files. A file: what it does, what uses it, what it uses and its findings. An area or a part: its files, its links and its findings. A story: its steps. A few hundred tokens at most.',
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

const given = (args) => ({ view: args?.view, about: args?.about });

const mapNow = async (root) => recordArchitecture({ root, checkout: await checkoutOf(root) });

export const lookUp = async (root, args, read = mapNow) =>
  findPlace({ root, record: args?.view === 'ui' ? null : await read(root) }, given(args));

export async function runApp(tool, args, root, read = mapNow) {
  const found = await lookUp(root, args, read);
  if (!found.ok) {
    return { isError: true, text: found.text };
  }
  if (tool === LOOK) {
    return { isError: false, text: found.text };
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

export { ABOUT_MAX };
