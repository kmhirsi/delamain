import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { FINDINGS_MAX, SEVERITIES, checkAudit } from '../health/architecture/threat-audit.mjs';
import { THREAT_DOC, parseThreats } from '../health/architecture/threat-model.mjs';
import { diskTree } from '../health/architecture/threat-tree.mjs';

export const REPORT = 'report_audit';

const said = (description) => ({ type: 'string', description });

export const REPORT_SPEC = {
  name: REPORT,
  description:
    'Hand in the audit of one threat of the threat model. The findings show on that threat in the Security lens, each with its line, for the owner to decide on. Use it only when the owner asked for an audit.',
  inputSchema: {
    type: 'object',
    required: ['threat', 'findings', 'held', 'read'],
    properties: {
      threat: said('The id of the threat, as the prompt gives it.'),
      findings: {
        type: 'array',
        description: `Every hole you found, at most ${FINDINGS_MAX}, the small ones too. Empty when everything holds.`,
        items: {
          type: 'object',
          required: ['title', 'attack', 'path', 'line', 'quote', 'guard', 'severity', 'sure'],
          properties: {
            title: said('What goes wrong, in one short line.'),
            attack: said('What the attacker sends, step by step, and what they get.'),
            path: said('The file, from the root of the repo, with forward slashes.'),
            line: { type: 'integer' },
            quote: said('The exact line of code.'),
            guard: said('The guard that should stop it, and why it does not.'),
            severity: { enum: SEVERITIES },
            sure: { type: 'integer', description: '0 to 100' },
          },
        },
      },
      held: {
        type: 'array',
        items: { type: 'string' },
        description: 'Guards you tried to get past and that hold, a few words each.',
      },
      read: {
        type: 'array',
        items: { type: 'string' },
        description: 'Every file of the repo you read for this, from the root of the repo.',
      },
    },
  },
};

function modelOf(root) {
  const file = path.join(root, THREAT_DOC);
  const { model, errors } = existsSync(file) ? parseThreats(readFileSync(file, 'utf8')) : { errors: ['none'] };
  return errors.length > 0 ? null : model;
}

export function readAudit(root, input, tree = diskTree(root)) {
  const model = modelOf(root);
  return model
    ? checkAudit(input, { model, tree })
    : { ok: false, error: `There is no ${THREAT_DOC} that can be read, so there is no threat to audit.` };
}

export function runReport(args, root) {
  const read = readAudit(root, args);
  if (!read.ok) {
    return { isError: true, text: read.error };
  }
  const { findings, dropped } = read;
  return {
    isError: false,
    text: [
      findings.length > 0
        ? `The owner sees ${findings.length} of them on the threat, and decides on each.`
        : 'The owner sees that nothing was found, and which files you read.',
      ...(dropped.length > 0
        ? [
            `Left out, because the server could not find them in the code: ${dropped.map((one) => `"${one.title}" (${one.why})`).join('; ')}.`,
            'If one is real, call this tool again with the whole report and the exact line of the file.',
          ]
        : []),
      'Say in one or two sentences what you found and what you did not read, then stop.',
    ].join(' '),
  };
}
