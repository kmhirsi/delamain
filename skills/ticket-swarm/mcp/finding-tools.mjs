import { spawnSync } from 'node:child_process';

export const FINDINGS = 'findings';
export const ACCEPT = 'accept_findings';
export const REOPEN = 'reopen_findings';
export const FINDING_TOOLS = [FINDINGS, ACCEPT, REOPEN];

const LENSES = ['structure', 'quality', 'security'];
const NO_COMMAND = 'This server was started without the findings command. Run: npx @kmhirsi/delamain findings';
const WAIT_MS = 5 * 60e3;
const strings = { type: 'array', items: { type: 'string' } };
const only = {
  ...strings,
  description: 'For a rule break only: the files whose imports are meant. Leave it out for all of its imports.',
};

export const FINDING_SPECS = [
  {
    name: FINDINGS,
    description:
      'List the findings of the architecture record (the Architecture view), each with its id: what is left to look at, and what the owner accepted, with the reason.',
    inputSchema: {
      type: 'object',
      properties: {
        lens: { type: 'string', enum: LENSES, description: 'Only one lens. Leave it out for every lens.' },
        hints: { type: 'boolean', description: 'List the hints too. They are no faults.' },
      },
    },
  },
  {
    name: ACCEPT,
    description:
      'Record findings as accepted exceptions, in a file of the repo. Only for findings the owner agreed, in this conversation, to leave as they are. An accepted finding leaves the map and the lists, and comes back when it grows.',
    inputSchema: {
      type: 'object',
      required: ['findings'],
      properties: {
        findings: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'reason'],
            properties: {
              id: { type: 'string', description: 'The id of the finding, without the brackets.' },
              reason: { type: 'string', description: 'One sentence: why it stays, as the owner agreed.' },
              only,
            },
          },
        },
      },
    },
  },
  {
    name: REOPEN,
    description: 'Take accepted findings back, when the owner asks for it: they are to look at again.',
    inputSchema: { type: 'object', required: ['ids'], properties: { ids: strings, only } },
  },
];

const texts = (value) => (Array.isArray(value) ? value.filter((one) => typeof one === 'string' && one) : []);

function argvOf(tool, args) {
  if (tool === FINDINGS) {
    const lens = LENSES.includes(args.lens) ? [`--lens=${args.lens}`] : [];
    return ['list', ...lens, ...(args.hints === true ? ['--hints'] : [])];
  }
  if (tool === ACCEPT) {
    return ['accept', '--stdin'];
  }
  return ['reopen', ...texts(args.only).map((file) => `--only=${file}`), '--', ...texts(args.ids)];
}

export function runFindings(tool, args, { argv = process.argv.slice(2), spawn = spawnSync } = {}) {
  const [root, command] = argv;
  if (!command) {
    return { isError: true, text: NO_COMMAND };
  }
  const run = spawn(process.execPath, [command, `--root=${root}`, ...argvOf(tool, args ?? {})], {
    cwd: root,
    encoding: 'utf8',
    input: tool === ACCEPT ? JSON.stringify(args?.findings ?? []) : '',
    timeout: WAIT_MS,
    maxBuffer: 16 << 20,
    windowsHide: true,
  });
  const isError = run.status !== 0;
  const said = String((isError ? run.stderr : run.stdout) ?? '').trim();
  return { isError, text: said || run.error?.message || 'The findings could not be read.' };
}
