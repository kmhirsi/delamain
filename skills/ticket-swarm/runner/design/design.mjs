import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { commits, demoDir, demoRunning, MARKER, realDeps } from '../demo/demo.mjs';
import { readJson, TEST_FILE } from '../files.mjs';
import { reviewParts } from '../merge/review.mjs';
import { hiddenSpawn } from '../run-files/hidden.mjs';

export const DESIGN_ROLE = 'swarm-design-reviewer';
const TIER = { model: 'tier1', effort: 'medium' };
const PART_LINES = 2000;
const SKILL = new URL('../../../design-notes/SKILL.md', import.meta.url);
const NOT_CODE =
  /(?:^|\/)(?:fixtures|__fixtures__|testdata|vendor|node_modules|dist|build)\/|\.(?:md|json|jsonl|lock|svg|txt|csv|snap|ya?ml|toml)$|\.min\.\w+$/u;
const TEST = new RegExp(TEST_FILE, 'u');

const text = (description) => ({ type: 'string', description });

export const NOTES_SCHEMA = {
  type: 'object',
  properties: {
    notes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: text('what is untidy, one short plain sentence, no code names'),
          cost: text('what goes wrong at the next change, one plain sentence that names that change'),
          fix: text('the smallest cure, one sentence for the programmer'),
          smell: text('the row of the table'),
          places: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                path: { type: 'string' },
                line: { type: 'integer' },
                quote: text('the exact text of that line'),
              },
              required: ['path', 'line', 'quote'],
            },
          },
        },
        required: ['title', 'cost', 'fix', 'smell', 'places'],
      },
    },
  },
  required: ['notes'],
};

export const CHECK_SCHEMA = {
  type: 'object',
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          n: { type: 'integer', description: 'the number of the note' },
          verdict: { type: 'string', enum: ['true', 'partly', 'false'] },
          title: text(
            'partly: the title with the mistake corrected, one plain sentence with no code names, paths or lines; else empty',
          ),
          cost: text(
            'partly: the cost with the mistake corrected, one plain sentence with no code names, paths or lines; else empty',
          ),
          why: text('partly or false: what the note gets wrong, with path:line'),
        },
        required: ['n', 'verdict', 'title', 'cost', 'why'],
      },
    },
  },
  required: ['verdicts'],
};

export const designOn = (cfg) => cfg?.swarm?.designNotes !== false;

export const notesFile = (root, parent) => path.join(root, '.claude', 'swarm', 'design', `p${parent}.json`);

export function codeRows(numstat) {
  return numstat
    .split('\n')
    .filter((row) => {
      const [added, , file] = row.split('\t');
      return file && added !== '-' && !NOT_CODE.test(file) && !TEST.test(file);
    })
    .join('\n');
}

const skillText = () => readFileSync(SKILL, 'utf8').replace(/^---[\s\S]*?\n---\r?\n/u, '');

function writePrompt({ parent, base, files }) {
  return `Write the design notes of feature #${parent}. The base commit is ${base}. Review only the changes to the files below; read others only to understand them.
<files>
${files.join('\n')}
</files>

Follow this skill:

${skillText()}`;
}

const noteLines = (note, at) =>
  [
    `## ${at + 1}`,
    `Title: ${note.title}`,
    `Cost: ${note.cost}`,
    'Places:',
    ...(note.places ?? []).map((place) => `- ${place.path}:${place.line}  ${String(place.quote).split('\n')[0]}`),
  ].join('\n');

function checkPrompt(notes) {
  return `Check the design notes below, which another reviewer wrote about the code in your folder. Give one verdict for every number.

- "true": the claim and its consequence hold.
- "partly": the main point holds, but a count, a place or the consequence is wrong. Give the title and the cost corrected, one plain sentence each, with no code names; the proof goes in "why".
- "false": the main point does not hold.

${notes.map(noteLines).join('\n\n')}`;
}

export function judged(notes, verdicts) {
  const by = new Map((verdicts ?? []).map((one) => [one.n, one]));
  return notes.flatMap((note, at) => {
    const said = by.get(at + 1);
    if (!said || said.verdict === 'false') {
      return [];
    }
    return said.verdict === 'partly'
      ? [{ ...note, title: said.title?.trim() || note.title, cost: said.cost?.trim() || note.cost }]
      : [note];
  });
}

async function partNotes({ parent, base, cwd, files, at }, ask) {
  const { notes = [] } = await ask(writePrompt({ parent, base, files }), NOTES_SCHEMA, `write-${at}`, cwd);
  if (notes.length === 0) {
    return { wrote: 0, notes };
  }
  const { verdicts } = await ask(checkPrompt(notes), CHECK_SCHEMA, `check-${at}`, cwd);
  return { wrote: notes.length, notes: judged(notes, verdicts) };
}

export async function runDesign({ cfg, parent }, deps) {
  const { base, head } = await commits(deps, cfg.root, parent);
  const dir = demoDir(cfg.root, parent, 'design');
  const marker = path.join(dir, MARKER);
  if (demoRunning(readJson(marker))) {
    await deps.log(`DESIGN of p${parent} runs already`);
    return null;
  }
  const cwd = path.join(dir, 'head');
  const ask = (prompt, schema, milestone) =>
    deps.runAgent({ role: DESIGN_ROLE, cwd, prompt, schema, parent, milestone });
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(marker, JSON.stringify({ pid: process.pid, head }));
  try {
    await deps.clone(cfg.root, cwd, head);
    const rows = codeRows(String((await deps.git(cwd, 'diff', '--numstat', '--no-renames', `${base}...HEAD`)) ?? ''));
    const parts = reviewParts(rows, PART_LINES);
    const done = await Promise.allSettled(
      parts.map((files, at) => partNotes({ parent, base, cwd, files, at: at + 1 }, ask)),
    );
    const good = done.filter((one) => one.status === 'fulfilled').map((one) => one.value);
    const failed = done.filter((one) => one.status === 'rejected');
    const notes = good.flatMap((one) => one.notes);
    const wrote = good.reduce((sum, one) => sum + one.wrote, 0);
    if (good.length > 0) {
      const file = notesFile(cfg.root, parent);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify({ at: deps.now().toISOString(), head, notes }, null, 2)}\n`);
    }
    const lost =
      failed.length > 0 ? `, ${failed.length} of ${parts.length} parts not read: ${failed[0].reason?.message}` : '';
    await deps.log(
      `DESIGN p${parent} head ${head.slice(0, 7)}: ${notes.length} notes, ${wrote - notes.length} left out as false${lost}`,
    );
    return { head, notes, wrote, failed: failed.length };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

export async function designCommand(cfg, [count]) {
  const parent = Number(count);
  if (!parent) {
    throw new Error('design needs a parent, like: design 267');
  }
  const deps = await realDeps(cfg, parent, { tier: TIER, name: 'design' });
  try {
    await runDesign({ cfg, parent }, deps);
  } catch (error) {
    await deps.log(`DESIGN not done for p${parent}: ${error.message}`);
    process.exitCode = 1;
  }
}

export function startDesign(cfg, parent) {
  const swarm = path.join(import.meta.dirname, '..', '..', 'swarm.mjs');
  const options = { cwd: cfg.root, detached: true, stdio: 'ignore' };
  const child = hiddenSpawn(process.execPath, [swarm, 'design', String(parent)], options);
  child.on('error', () => {});
  child.unref();
}
