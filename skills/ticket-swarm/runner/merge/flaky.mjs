import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const MAX_LIST = 20;
const MAX_OUTPUT = 3000;

export const flakyFile = (root) => path.join(root, '.claude', 'swarm', 'flaky.json');

export function readFlaky(root) {
  try {
    const { files } = JSON.parse(readFileSync(flakyFile(root), 'utf8'));
    return files && typeof files === 'object' && !Array.isArray(files) ? files : {};
  } catch (error) {
    if (error.code === 'ENOENT') {
      return {};
    }
    throw new Error(`${flakyFile(root)} could not be read: ${error.message}`, { cause: error });
  }
}

function writeFlaky(root, files) {
  const file = flakyFile(root);
  mkdirSync(path.dirname(file), { recursive: true });
  const draft = `${file}.${process.pid}.tmp`;
  writeFileSync(draft, `${JSON.stringify({ files }, null, 2)}\n`);
  renameSync(draft, file);
}

const added = (list, value) => (list.includes(value) ? list : [...list, value].slice(-MAX_LIST));

export function recordFlaky(root, { files, ticket, key, cmd, output, now = new Date() }) {
  const all = readFlaky(root);
  const t = now.toISOString();
  for (const name of files) {
    const was = all[name] ?? { hits: 0, seen: 0, tickets: [], runs: [], first: t, issue: null };
    all[name] = {
      ...was,
      hits: was.hits + 1,
      tickets: ticket ? added(was.tickets, ticket) : was.tickets,
      runs: key ? added(was.runs, key) : was.runs,
      cmd,
      last: t,
      output: String(output ?? '').slice(-MAX_OUTPUT),
    };
  }
  writeFlaky(root, all);
}

export function openFlaky(files) {
  return Object.entries(files)
    .filter(([, f]) => !f.issue && f.hits > (f.seen ?? 0))
    .map(([file, f]) => Object.assign({ file }, f))
    .toSorted((a, b) => String(b.last).localeCompare(String(a.last)));
}

export function dismissFlaky(root) {
  const all = readFlaky(root);
  for (const f of Object.values(all)) {
    f.seen = f.hits;
  }
  writeFlaky(root, all);
  return Object.keys(all).length;
}

export function flakyIssue(f) {
  const where = [
    `- Hits: ${f.hits}, first ${f.first}, last ${f.last}`,
    `- Tickets: ${f.tickets.map((n) => `#${n}`).join(', ') || 'none'}`,
    `- Runs: ${f.runs.join(', ') || 'none'}`,
    `- Gate: \`${f.cmd}\``,
  ];
  return {
    title: `Flaky test: ${f.file}`,
    body: [
      '## What',
      '',
      `\`${f.file}\` failed in a ticket gate under load, then passed when run alone. The gate passed the round, so the failure would otherwise be lost. A flaky test is a defect: a race, a timeout that depends on the machine, or state shared between tests.`,
      '',
      ...where,
      '',
      '## Output of the failed run',
      '',
      '```text',
      f.output || '(no output)',
      '```',
      '',
      '## Acceptance',
      '',
      '- The cause is found and fixed, and the test passes under load as it does alone.',
    ].join('\n'),
  };
}

export function fileFlakyIssues(root, createIssue) {
  const all = readFlaky(root);
  const opened = [];
  for (const f of openFlaky(all)) {
    const n = createIssue({ ...flakyIssue(f), labels: ['needs-triage'] });
    all[f.file] = { ...all[f.file], issue: n, seen: all[f.file].hits };
    writeFlaky(root, all);
    opened.push({ file: f.file, issue: n });
  }
  return opened;
}
