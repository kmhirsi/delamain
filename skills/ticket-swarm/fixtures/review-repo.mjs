// The repository of the agent review tests (#241, SPEC 5.10): the architecture fixture with an ADR and the review
// skills, whose agent runs are the stand-in Provider. The stand-in answers with a value made from the schema the
// review asks for.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { makeArchitectureRepo } from './architecture-harness.mjs';
import { STAND_IN_ID, registerStandInProvider } from './stand-in-provider.mjs';

export const COST = 0.0347;
export const ADR = 'Keep the saves as JSON';
export const SKILL = 'improve-codebase-architecture';
export const OWN_SKILL = 'own-architecture-review';
export const CANDIDATE_FILE = 'saves/store.mjs';

/** The CLI of the stand-in: keeps its prompt, counts its run and prints the answer as a stream-json result. */
const FAKE_CLI = `
const { appendFileSync, readFileSync } = require('node:fs');
const [answerFile, runsFile] = process.argv.slice(2);
let prompt = '';
process.stdin.on('data', (chunk) => { prompt += chunk; });
process.stdin.on('end', () => {
  appendFileSync(runsFile, JSON.stringify(prompt) + '\\n');
  const text = readFileSync(answerFile, 'utf8');
  const usage = { input_tokens: 10, output_tokens: 5 };
  console.log(JSON.stringify({ type: 'system', subtype: 'init', model: 'standin-tiny' }));
  console.log(JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }], usage } }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: text,
    structured_output: JSON.parse(text), total_cost_usd: ${COST}, duration_ms: 5, usage }));
});
`;

/** The value of a property about the ADR, of type `type`: only the first candidate contradicts the ADR. */
function adrValue(type, n) {
  if (type === 'boolean') return n === 0;
  const named = n === 0 ? ADR : '';
  return type === 'array' ? [named].filter(Boolean) : named;
}

/** A list that fits the schema node `node` at the property path `at`, for candidate `n`. */
function sampleList(node, at, n) {
  if (/^files?$/iu.test(at.at(-1) ?? '')) return [CANDIDATE_FILE];
  if (node.items?.properties?.title) return [0, 1].map((i) => sample(node.items, at, i));
  return [sample(node.items ?? { type: 'string' }, at, n)];
}

/**
 * A value that fits the schema node `node` at the property path `at`, for candidate `n`. A text names its candidate
 * and property (`m0-problem`). Only the first candidate contradicts the ADR.
 */
export function sample(node, at, n) {
  const type = [node?.type].flat().find((t) => t !== 'null');
  if (/adr|contradict/iu.test(at.at(-1) ?? '') && type !== 'object') return adrValue(type, n);
  if (node?.enum) return node.enum[n === 0 ? 0 : node.enum.length - 1];
  if (type === 'object' || node?.properties) {
    return Object.fromEntries(Object.entries(node.properties ?? {}).map(([k, v]) => [k, sample(v, [...at, k], n)]));
  }
  if (type === 'array') return sampleList(node, at, n);
  if (type === 'integer' || type === 'number') return 1;
  if (type === 'boolean') return true;
  // The names of the path inside a candidate: the list that holds the candidates is left out.
  const inner = at.length > 1 ? at.slice(1) : at;
  return `m${n}-${inner.join('.')}`;
}

export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

function write(root, name, text) {
  const file = path.join(root, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** Adds the ADR, the review skills and the board that names the stand-in to the repository at `root`. */
function addReviewFiles(root, health) {
  write(
    root,
    'docs/adr/0001-json-saves.md',
    `# ${ADR}\n\n\`saves/format.mjs\` writes JSON, so a player can read it.\n`,
  );
  git(root, 'add', '--', 'docs/adr/0001-json-saves.md');
  git(root, 'commit', '-q', '--no-verify', '-m', 'An ADR');
  for (const skill of [SKILL, OWN_SKILL]) {
    write(root, `.claude/skills/${skill}/SKILL.md`, `# ${skill}\n\nskillmarker-${skill}\n`);
  }
  write(root, 'docs/agents/board.json', JSON.stringify({ swarm: { provider: STAND_IN_ID }, health }));
}

/** Registers the stand-in, whose runs answer from the schema and are kept in a file; returns the file. */
function registerAnswers(root) {
  const cli = path.join(root, '.claude', 'fake-cli.cjs');
  const answerFile = path.join(root, '.claude', 'answer.json');
  const runsFile = path.join(root, '.claude', 'runs.txt');
  writeFileSync(cli, FAKE_CLI);
  writeFileSync(runsFile, '');
  registerStandInProvider({
    models: ['standin-tiny'],
    findBin: () => process.execPath,
    workerArgs: (ctx = {}) => {
      const schema = typeof ctx.schema === 'string' ? JSON.parse(ctx.schema) : (ctx.schema ?? {});
      const answer = sample({ ...schema, type: 'object' }, [], 0);
      if (schema.properties?.status) answer.status = 'pass';
      writeFileSync(answerFile, JSON.stringify(answer));
      return [cli, answerFile, runsFile];
    },
    costOf: () => ({ usd: COST, estimate: false }),
  });
  return runsFile;
}

/**
 * The architecture fixture with an ADR and the skills, whose agent runs are the stand-in. `review(root)` gives the
 * test's review of a place, `(part, area) => answer`.
 */
export function reviewRepo(t, { health, review } = {}) {
  const { root } = makeArchitectureRepo();
  // What holds the folder, such as a server and its health child: closed before the folder goes. One hook does
  // both, because a hook that fails skips the hooks after it, and a server left open keeps this file running.
  const closers = [];
  t.after(async () => {
    await Promise.all(closers.map((close) => close()));
    // Not `rmSync`: its retries block the event loop, and the health child then never reads the end of its input.
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  });
  addReviewFiles(root, health);
  const runsFile = registerAnswers(root);
  /** The prompts of the reviews that ran. */
  const prompts = () =>
    readFileSync(runsFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((prompt) => /skillmarker-/u.test(prompt));
  const change = (file) => {
    appendFileSync(path.join(root, file), 'export const changed = true;\n');
    git(root, 'add', '--', file);
    git(root, 'commit', '-q', '--no-verify', '-m', `Change ${file}`);
  };
  return { root, prompts, review: review?.(root), change, closers };
}
