export const OFFER_APP = 'offer_run_app';

export const LINES_MAX = 4;
const NAME_MAX = 40;
const LINE_MAX = 500;
const FOLDER_MAX = 300;
const CONTROL = /\p{Cc}/u;
const ADDRESS =
  /^(?<scheme>https?:\/\/)?(?<host>localhost|127\.0\.0\.1|\[::1\])(?::(?<port>\d{1,5}))?(?<path>\/[^\s\\]*)?$/iu;

const said = (description) => ({ type: 'string', description });

export const OFFER_APP_SPEC = {
  name: OFFER_APP,
  description:
    'Offer the owner a command for the Run app button of the title bar: how this repo is started. The owner sees a card with the command and adds it or not. Nothing is started, and nothing is added until they press Add it.',
  inputSchema: {
    type: 'object',
    required: ['name', 'command'],
    properties: {
      name: said(`What it starts, in at most ${NAME_MAX} characters: "Web app", "Site and API".`),
      command: said(
        `The command as it is typed in a terminal. For things that run side by side, one command on each line, at most ${LINES_MAX}: each gets a terminal of its own, and starts when the one before it answers at its address, or has ended well.`,
      ),
      folder: said(
        'The folder it runs in, from the root of the repo, with forward slashes. Leave it out for the root.',
      ),
      address: said('Where the app then opens, such as "localhost:5173". Leave it out when it has no page.'),
    },
  },
};

export function readAddress(text) {
  const found = ADDRESS.exec(text)?.groups;
  if (!found) {
    return null;
  }
  const scheme = (found.scheme ?? 'http://').toLowerCase();
  const port = Number(found.port ?? (scheme === 'https://' ? 443 : 80));
  return port > 0 && port < 65_536 ? { scheme, host: found.host.toLowerCase(), port, path: found.path ?? '' } : null;
}

const textOf = (value) => (typeof value === 'string' ? value.trim() : '');

const refused = (error) => ({ ok: false, error });

export function readApp(given) {
  const name = textOf(given?.name);
  const lines = textOf(given?.command)
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
  const folder = textOf(given?.folder).replaceAll('\\', '/').replace(/^\.\//u, '').replace(/\/+$/u, '') || '.';
  const address = textOf(given?.address);
  if (!name || name.length > NAME_MAX || CONTROL.test(name)) {
    return refused(`Give it a name of at most ${NAME_MAX} characters.`);
  }
  if (lines.length === 0) {
    return refused('Write the command that starts it.');
  }
  if (lines.length > LINES_MAX) {
    return refused(`At most ${LINES_MAX} commands, one on each line.`);
  }
  if (lines.some((line) => line.length > LINE_MAX || CONTROL.test(line))) {
    return refused(`A command has at most ${LINE_MAX} characters, on one line.`);
  }
  const outside = /^(?:[a-z]:|\/)/iu.test(folder) || folder.split('/').includes('..');
  if (outside || folder.length > FOLDER_MAX || CONTROL.test(folder)) {
    return refused('The folder is inside the repo, such as "server".');
  }
  if (address && !readAddress(address)) {
    return refused('The address is on this computer, such as "localhost:5173".');
  }
  return { ok: true, app: { name, command: lines.join('\n'), folder, address: address || null } };
}

export function runOffer(args) {
  const read = readApp(args);
  if (!read.ok) {
    return { isError: true, text: read.error };
  }
  return {
    isError: false,
    text: 'The owner sees the command on a card, with Add it and No. Nothing is added or started before they press. Say in one or two sentences why this command starts the app, then stop: do not start it yourself.',
  };
}
