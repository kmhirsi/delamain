// The agent review of a part or an area (#241, SPEC 5.10): `reviewPlace`, `POST /codebase/review` and the panel. The
// stand-in Provider answers in place of the agent, with an answer made from the schema the review asks for.
// The slow tests of this subject are in webui-codebase-review.e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { STAND_IN_ID, registerStandInProvider } from '../../fixtures/stand-in-provider.mjs';
import { REVIEW_SKILLS } from '../../health/context/review.mjs';
import { codebaseOf } from './webui-codebase.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

// Imported on first use, so each test fails on its own while the module is missing.
const reviewPlace = async (options) => (await import('./webui-codebase-review.mjs')).reviewPlace(options);
const COST = 0.0347;
const ADR = 'Keep the saves as JSON';
const SKILL = 'improve-codebase-architecture';
const OWN_SKILL = 'own-architecture-review';
const STRENGTHS = new Set(['Strong', 'Worth exploring', 'Speculative']);
const SAVES_FILES = ['saves/index.mjs', 'saves/store.mjs', 'saves/format.mjs'];
const CANDIDATE_FILE = 'saves/store.mjs';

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

/**
 * A value that fits the schema node `node` at the property path `at`, for candidate `n`. A text names its candidate
 * and property (`m0-problem`). Only the first candidate contradicts the ADR.
 */
function sample(node, at, n) {
  const key = at.at(-1) ?? '';
  const type = [node?.type].flat().find((t) => t !== 'null');
  if (/adr|contradict/iu.test(key) && type !== 'object') {
    if (type === 'boolean') return n === 0;
    const named = n === 0 ? ADR : '';
    return type === 'array' ? [named].filter(Boolean) : named;
  }
  if (node?.enum) {
    return node.enum[n === 0 ? 0 : node.enum.length - 1];
  }
  if (type === 'object' || node?.properties) {
    return Object.fromEntries(Object.entries(node.properties ?? {}).map(([k, v]) => [k, sample(v, [...at, k], n)]));
  }
  if (type === 'array') {
    if (/^files?$/iu.test(key)) return [CANDIDATE_FILE];
    if (node.items?.properties?.title) return [0, 1].map((i) => sample(node.items, at, i));
    return [sample(node.items ?? { type: 'string' }, at, n)];
  }
  if (type === 'integer' || type === 'number') return 1;
  if (type === 'boolean') return true;
  // The names of the path inside a candidate: the list that holds the candidates is left out.
  const inner = at.length > 1 ? at.slice(1) : at;
  return `m${n}-${inner.join('.')}`;
}

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

function write(root, name, text) {
  const file = path.join(root, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** The architecture fixture with an ADR and the skills, whose agent runs are the stand-in. */
function repo(t, { health } = {}) {
  const { root } = makeArchitectureRepo();
  // What holds the folder, such as a server and its health child: closed before the folder goes. One hook does
  // both, because a hook that fails skips the hooks after it, and a server left open keeps this file running.
  const closers = [];
  t.after(async () => {
    await Promise.all(closers.map((close) => close()));
    // Not `rmSync`: its retries block the event loop, and the health child then never reads the end of its input.
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  });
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
  /** The prompts of the reviews that ran. */
  const prompts = () =>
    readFileSync(runsFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((prompt) => /skillmarker-/u.test(prompt));
  const review = async (part, area) => reviewPlace({ root, part, area, snapshot: await codebaseOf(root) });
  const change = (file) => {
    appendFileSync(path.join(root, file), 'export const changed = true;\n');
    git(root, 'add', '--', file);
    git(root, 'commit', '-q', '--no-verify', '-m', `Change ${file}`);
  };
  return { root, prompts, review, change, closers };
}

const OPTIONS = { timeout: 60e3 };

void test('REVIEW_SKILLS has the architecture kind', () => {
  assert.equal(REVIEW_SKILLS.architecture, SKILL);
});

void test('a first review returns candidates with every field, the files read and the cost', OPTIONS, async (t) => {
  const { prompts, review } = repo(t);
  const answer = await review('Saves');
  assert.equal(prompts().length, 1);
  assert.equal(answer.cached, false);
  assert.equal(answer.cost, COST);
  for (const file of SAVES_FILES) {
    assert.ok(JSON.stringify(answer.read).includes(file), `${file} is read: ${JSON.stringify(answer.read)}`);
  }
  assert.equal(answer.candidates.length, 2);
  for (const [n, candidate] of answer.candidates.entries()) {
    const text = JSON.stringify(candidate);
    assert.equal(candidate.title, `m${n}-title`);
    assert.deepEqual(candidate.files, [CANDIDATE_FILE]);
    assert.equal(candidate.problem, `m${n}-problem`);
    assert.equal(candidate.solution, `m${n}-solution`);
    assert.ok(candidate.benefits, `benefits in ${text}`);
    assert.match(text, new RegExp(`m${n}-[\\w.]*(benefits|leverage)`, 'iu'), 'the benefits');
    assert.match(text, new RegExp(`m${n}-[\\w.]*before`, 'iu'), 'the shape before');
    assert.match(text, new RegExp(`m${n}-[\\w.]*after`, 'iu'), 'the shape after');
    assert.ok(STRENGTHS.has(candidate.strength), `a strength: ${candidate.strength}`);
  }
});

void test('a candidate that contradicts an ADR names it, and another names none', OPTIONS, async (t) => {
  const { review } = repo(t);
  const [first, second] = (await review('Saves')).candidates;
  assert.ok(JSON.stringify(first).includes(ADR), JSON.stringify(first));
  assert.ok(!JSON.stringify(second).includes(ADR), JSON.stringify(second));
});

void test('the agent gets the skill and what is known about the place', OPTIONS, async (t) => {
  const { prompts, review } = repo(t);
  await review('Saves');
  const [prompt] = prompts();
  assert.ok(prompt.includes(`skillmarker-${SKILL}`), 'the skill');
  for (const text of [
    'Keeps each save of a player on disk',
    ...SAVES_FILES,
    'loadSave',
    'Command line',
    'writeRecord',
    'Web UI takes writeRecord from saves/store.mjs',
    'exportSave',
    ADR,
  ]) {
    assert.ok(prompt.includes(text), `the prompt has "${text}"`);
  }
});

void test('health.reviewSkills.architecture replaces the skill', OPTIONS, async (t) => {
  const { prompts, review } = repo(t, { health: { reviewSkills: { architecture: OWN_SKILL } } });
  await review('Saves');
  const [prompt] = prompts();
  assert.ok(prompt.includes(`skillmarker-${OWN_SKILL}`));
  assert.ok(!prompt.includes(`skillmarker-${SKILL}`));
});
