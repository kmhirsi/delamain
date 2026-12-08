// The agent review of a part or an area (#241, SPEC 5.10): `reviewPlace`, `POST /codebase/review` and the panel. The
// stand-in Provider answers in place of the agent, with an answer made from the schema the review asks for.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { makeArchitectureRepo } from '../fixtures/architecture-harness.mjs';
import { STAND_IN_ID, registerStandInProvider } from '../fixtures/stand-in-provider.mjs';
import { REVIEW_SKILLS } from '../health/review.mjs';
import { codebaseOf } from './webui-codebase.mjs';
import { pageRoutes } from './webui-routes.mjs';
import { startServer } from './webui-server.mjs';
import { closeBrowser, launchBrowser } from './browser.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

// Imported on first use, so each test fails on its own while the module is missing.
const reviewPlace = async (options) => (await import('./webui-codebase-review.mjs')).reviewPlace(options);

const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'webui');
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

void test('a second review with the files unchanged makes no run', OPTIONS, async (t) => {
  const { prompts, review, change } = repo(t);
  const first = await review('Saves');
  const second = await review('Saves');
  assert.equal(second.cached, true);
  assert.deepEqual(second.candidates, first.candidates);
  assert.deepEqual(second.read, first.read);
  assert.equal(second.cost, COST);
  // A change outside the place keeps the answer.
  change('helpers/clamp.mjs');
  assert.equal((await review('Saves')).cached, true);
  assert.equal(prompts().length, 1);
});

void test('a changed file of the place makes the next review run again', OPTIONS, async (t) => {
  const { prompts, review, change } = repo(t);
  await review('Saves');
  change('saves/store.mjs');
  assert.equal((await review('Saves')).cached, false);
  assert.equal(prompts().length, 2);
});

void test('an area is reviewed over its own files, and keeps its own answer', OPTIONS, async (t) => {
  const { prompts, review } = repo(t);
  const area = await review('Web UI', 'Play screen');
  const read = JSON.stringify(area.read);
  assert.ok(read.includes('webui/play.mjs') && read.includes('webui/hud.mjs'), read);
  assert.ok(!read.includes('webui/settings.mjs'), `no file of another area: ${read}`);
  assert.equal((await review('Web UI')).cached, false);
  assert.equal((await review('Web UI', 'Play screen')).cached, true);
  assert.equal((await review('Web UI')).cached, true);
  assert.equal(prompts().length, 2);
});

async function serve(t) {
  const fixture = repo(t);
  const routes = pageRoutes({ root: fixture.root, orch: {}, changed() {}, saved: async () => {} });
  const server = createServer((req, res) => {
    if (!routes(req, res, new URL(req.url, 'http://127.0.0.1'))) {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  fixture.closers.push(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (url, options) => {
    const response = await fetch(`${base}${url}`, { ...options, signal: AbortSignal.timeout(50e3) });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  const post = (body, origin = base) =>
    call('/codebase/review', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { ...fixture, call, post };
}

void test('POST /codebase/review answers with the review of the place', OPTIONS, async (t) => {
  const { prompts, post } = await serve(t);
  const first = await post({ part: 'Saves' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.candidates.length, 2);
  assert.equal(first.body.cost, COST);
  assert.equal(first.body.cached, false);
  const second = await post({ part: 'Saves' });
  assert.equal(second.body.cached, true);
  assert.equal(prompts().length, 1);
  const area = await post({ part: 'Web UI', area: 'Play screen' });
  assert.equal(area.status, 200, JSON.stringify(area.body));
  assert.equal(prompts().length, 2);
});

void test('no review runs without a request of the page', OPTIONS, async (t) => {
  const { prompts, call, post } = await serve(t);
  assert.equal((await call('/codebase')).status, 200);
  const foreign = await post({ part: 'Saves' }, 'http://elsewhere.example');
  assert.equal(foreign.status, 403);
  assert.equal(prompts().length, 0);
});

// The panel, in a browser.

let chrome = null;

const HAS_PLAYWRIGHT = (() => {
  try {
    createRequire(import.meta.url).resolve('playwright-core');
    return true;
  } catch {
    return false;
  }
})();

const SKIP = HAS_PLAYWRIGHT
  ? await (chrome = launchBrowser()).then(
      () => false,
      (error) => `no browser can start: ${error.message.split('\n')[0]}`,
    )
  : 'playwright-core not installed';

after(async () => {
  const browser = await chrome?.catch(() => null);
  await closeBrowser(browser);
});

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
};

/** The panel of the part Saves, in a page of the real server. */
async function panel(t) {
  const fixture = repo(t);
  cpSync(FIXTURE, fixture.root, { recursive: true, force: false });
  const home = mkdtempSync(path.join(tmpdir(), 'webui-codebase-review-home-'));
  fixture.closers.push(() => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const server = await startServer({ root: fixture.root, port: 0, exec, spawn, home });
  fixture.closers.push(() => server.close());
  await server.loaded();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  fixture.closers.push(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(15e3);
  await page.goto(`${server.url.replace(/\/$/u, '')}/#codebase/Saves`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  const view = page.locator('#view');
  await view.getByRole('button', { name: /numbers and review/iu }).click();
  const button = view.getByRole('button', { name: /^\s*review\s*$/iu });
  await button.waitFor();
  return { ...fixture, page, view, button };
}

const planFix = (scope) => {
  const name = /plan a fix/iu;
  return scope.getByRole('button', { name }).or(scope.getByRole('link', { name }));
};

void test(
  'the panel runs a review on Review, shows it, dismisses a candidate and plans a fix',
  { timeout: 60e3, skip: SKIP },
  async (t) => {
    const { page, view, button, prompts } = await panel(t);
    await sleep(1000);
    assert.equal(prompts().length, 0, 'the panel alone runs nothing');
    await button.click();
    await view.getByText('m0-title').first().waitFor();
    await view.getByText('m1-title').first().waitFor();
    // The files read are behind their count.
    await view.getByText(/files read/iu).click();
    const text = await view.innerText();
    for (const want of ['m0-problem', 'm0-solution', CANDIDATE_FILE.split('/')[1], 'format.mjs', ADR]) {
      assert.ok(text.includes(want), `the panel has ${want}: ${text}`);
    }
    assert.match(text, /m0-[\w.]*before/iu);
    assert.match(text, /m0-[\w.]*after/iu);
    assert.match(text, /Strong|Worth exploring|Speculative/u);
    assert.match(text, /\$\s?0\.03/u, 'the cost');
    assert.match(text, /\bread\b/iu, 'what the agent read');

    await view
      .getByRole('button', { name: /dismiss/iu })
      .first()
      .click();
    await view.getByText('m0-title').first().waitFor({ state: 'hidden' });
    assert.ok(await view.getByText('m1-title').first().isVisible(), 'the other candidate stays');

    const card = view
      .locator('*')
      .filter({ hasText: 'm1-title' })
      .filter({ has: planFix(page) })
      .last();
    await planFix(card).first().click();
    await page.waitForFunction(() => /^#\/?plan/u.test(location.hash));
    await page.locator('#view[data-view="plan"] textarea').first().waitFor();
    // The Plan view draws again when it has read its sessions; the seed must stay.
    await sleep(2000);
    const seed = await page.evaluate(() =>
      [...document.querySelectorAll('#view input, #view textarea')].map((el) => el.value).join('\n'),
    );
    assert.ok(seed.includes('Saves'), `the part in: ${seed}`);
    assert.ok(seed.includes(SKILL), `the skill in: ${seed}`);
    assert.match(seed, /m1-(title|problem)/u, 'the candidate');
    assert.equal(prompts().length, 1);
  },
);
