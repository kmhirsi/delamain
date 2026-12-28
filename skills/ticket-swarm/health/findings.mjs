#!/usr/bin/env node
import '../../update-gh-board/path-only.mjs';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ACCEPTED_DOC, acceptIn, acceptedText, readAccepted, reopenIn } from './architecture/architecture-accepted.mjs';
import { lensesOf } from './architecture/architecture-findings.mjs';
import { recordArchitecture } from './architecture/architecture.mjs';
import { checkoutOf } from './architecture/checkout.mjs';
import { notesOf } from './architecture/design-notes.mjs';
import { recordsAt } from './quality/quality-history.mjs';
import { execFile } from './registry/shared.mjs';

const HELP = `Usage:
  delamain findings [--lens <lens>] [--hints] [--json]     List what the architecture record finds, each with its id
  delamain findings accept <id> --reason <text> [--only <file>]...
                                                           Record a finding as an accepted exception
  delamain findings accept --stdin                         Record several: a JSON list of { id, reason, only? }
  delamain findings reopen <id>... [--only <file>]...      Take an accepted finding back

Accept a finding only when the owner agreed to it. They are kept in ${ACCEPTED_DOC}: commit it.

Options:
  --lens <lens>  Only one lens: structure, quality or security
  --root <dir>   The repo (default: the current folder)`;

const LENSES = ['structure', 'quality', 'security'];
const KEPT = `Kept in ${ACCEPTED_DOC}: commit it with the next change.`;
const dayOf = (now) => new Date(now).toISOString().slice(0, 10);

function entriesOf(root) {
  const file = path.join(root, ACCEPTED_DOC);
  const { entries, note } = readAccepted(existsSync(file) ? readFileSync(file, 'utf8') : null);
  if (note) {
    throw new Error(`${ACCEPTED_DOC} cannot be read. Mend it first: a JSON list of { id, reason }.`);
  }
  return entries;
}

function write(root, entries) {
  const file = path.join(root, ACCEPTED_DOC);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, acceptedText(entries));
}

export async function findingsAt(root, { exec = execFile } = {}) {
  const checkout = await checkoutOf(root, undefined, exec);
  const snapshot = await recordArchitecture({ root, exec, checkout });
  const { accepted, ...lenses } = lensesOf(snapshot, { records: recordsAt(root, snapshot), notes: notesOf(root) });
  return { open: LENSES.flatMap((lens) => lenses[lens]), accepted, note: snapshot.note };
}

const nameOf = (one) => [one.title, one.measure].filter(Boolean).join(', ');

function openLine(one) {
  const was = one.was ? ` It was accepted (${one.was.reason}) and has grown since.` : '';
  return `[${one.ref}] ${nameOf(one)}\n    ${one.text}${was}`;
}

const LENS_NAMES = { structure: 'Structure', quality: 'Quality', security: 'Security' };

function perLens(problems) {
  const by = Map.groupBy(problems, (one) => one.lens ?? 'structure');
  const parts = LENSES.filter((lens) => by.has(lens)).map((lens) => `${LENS_NAMES[lens]} ${by.get(lens).length}`);
  return parts.length > 1 ? ` (${parts.join(', ')})` : '';
}

export function listText({ open, accepted, note }, hints) {
  const problems = open.filter((one) => one.severity !== 'info');
  const rest = open.filter((one) => one.severity === 'info');
  return [
    note ? `Note: ${note}\n` : null,
    `TO LOOK AT: ${problems.length}${perLens(problems)}`,
    ...problems.map(openLine),
    `\nHINTS: ${rest.length}${hints || rest.length === 0 ? '' : ' (not listed: ask for the hints to see them)'}`,
    ...(hints ? rest.map(openLine) : []),
    `\nACCEPTED: ${accepted.length}`,
    ...accepted.map(
      (one) => `[${one.ref}] ${nameOf(one)}\n    Accepted${dated(one.accepted.at)}: ${one.accepted.reason}`,
    ),
  ]
    .filter((line) => line !== null)
    .join('\n');
}

export function onLens({ open, accepted, note }, lens) {
  if (lens === undefined) {
    return { open, accepted, note };
  }
  if (!LENSES.includes(lens)) {
    throw new Error(`There is no lens ${lens}. Name one of: ${LENSES.join(', ')}.`);
  }
  const ofLens = (one) => (one.lens ?? 'structure') === lens;
  return { open: open.filter(ofLens), accepted: accepted.filter(ofLens), note };
}

const dated = (at) => (at ? ` ${at}` : '');

export async function accept(root, wanted, { exec = execFile, now = Date.now() } = {}) {
  if (!Array.isArray(wanted) || wanted.length === 0) {
    throw new Error('Name the findings to accept: a list of { id, reason, only? }.');
  }
  const { open, accepted } = await findingsAt(root, { exec });
  const at = dayOf(now);
  let entries = entriesOf(root);
  for (const { id, reason, only } of wanted) {
    const finding = open.find((one) => one.ref === id) ?? accepted.find((one) => one.ref === id && !one.pairs);
    if (!finding) {
      const held = accepted.some((one) => one.ref === id);
      throw new Error(
        held ? `${id} is accepted already.` : `There is no finding ${id}. List the findings to see their ids.`,
      );
    }
    entries = acceptIn(entries, finding, { reason, at, only: only ?? [] });
  }
  write(root, entries);
  return `Accepted ${wanted.map((one) => one.id).join(', ')}. ${KEPT}`;
}

export function reopen(root, ids, { only = [] } = {}) {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new Error('Name the accepted findings to reopen.');
  }
  write(
    root,
    ids.reduce((entries, id) => reopenIn(entries, id, { only }), entriesOf(root)),
  );
  return `Reopened ${ids.join(', ')}. ${KEPT}`;
}

const OPTIONS = {
  root: { type: 'string' },
  reason: { type: 'string' },
  only: { type: 'string', multiple: true, default: [] },
  lens: { type: 'string' },
  hints: { type: 'boolean', default: false },
  json: { type: 'boolean', default: false },
  stdin: { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
};

export async function main(argv, { cwd = process.cwd(), input = () => readFileSync(0, 'utf8') } = {}) {
  const { values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  const root = path.resolve(cwd, values.root ?? '.');
  const [what = 'list', ...ids] = positionals;
  if (values.help) {
    return HELP;
  }
  if (what === 'list') {
    const found = onLens(await findingsAt(root), values.lens);
    return values.json ? JSON.stringify(found, null, 2) : listText(found, values.hints);
  }
  if (what === 'accept') {
    const { reason, only } = values;
    return accept(root, values.stdin ? JSON.parse(input()) : ids.map((id) => ({ id, reason, only })));
  }
  if (what === 'reopen') {
    return reopen(root, ids, { only: values.only });
  }
  throw new Error(`Unknown command: ${what}\n\n${HELP}`);
}

function isMain() {
  try {
    return realpathSync(import.meta.filename) === realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isMain()) {
  try {
    process.stdout.write(`${await main(process.argv.slice(2))}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
