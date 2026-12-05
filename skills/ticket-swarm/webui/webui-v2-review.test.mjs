// The Review action of the context rows (#141): a cheap agent judges a doc against its skill. The owner clicks
// Review in a browser, the stand-in Provider answers, and `runChecks` and the Health view show the cached verdict.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { STAND_IN_ID, registerStandInProvider } from '../fixtures/stand-in-provider.mjs';
import { runChecks } from '../health/index.mjs';
import { scheduleChecks } from '../health/schedule.mjs';
import { startServer } from './webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'webui');
const ROWS = ['claude-md', 'map-doc', 'glossary', 'adr', 'coding-standards-doc'];
const COST = 0.0347;
/** The line of the rules file that a finding names. */
const LINE = 101;
const FINDING = 'findingmarker is vague';
const DETAIL = 'verdictdetail from the reviewer';

const SKILLS = ['writing-for-agents', 'codebase-design', 'domain-modeling', 'setup-coding-standards', 'custom-review'];
const markerOf = (skill) => `skillmarker-${skill}`;

/** A rules file with one paragraph on each odd line from line 3, which names its line. */
const RULES = `# Rules heading\n\n${Array.from({ length: 80 }, (_, i) => `Paragraph at line ${2 * i + 3}.\n`).join('\n')}`;

const FILES = {
  'CLAUDE.md': RULES,
  'docs/MAP.md': '# Map heading\n\nThe map.\n',
  'GLOSSARY.md': '# Words heading\n\n**zebra**:\nThe striped definition.\n',
  'docs/adr/0001-keep-it.md': '# Keep the kettle\n\nThe reason.\n',
  'docs/agents/coding-standards.md': '# Standards heading\n\nThe standard.\n',
};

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

/** A string of the answer: what the property `key` asks for. */
function textFor(key) {
  if (/file|path|doc/iu.test(key)) {
    return 'CLAUDE.md';
  }
  return /line|ref/iu.test(key) ? String(LINE) : FINDING;
}

/** A value that fits the schema node `node` of the property `key`, so the answer has the names the review asks for. */
function sample(node, key) {
  const type = [node?.type].flat().find((t) => t !== 'null');
  if (node?.enum) {
    return node.enum[0];
  }
  if (type === 'object' || node?.properties) {
    return Object.fromEntries(Object.entries(node.properties ?? {}).map(([k, v]) => [k, sample(v, k)]));
  }
  if (type === 'array') {
    const items = node.items ?? (/line|ref/iu.test(key) ? { type: 'integer' } : null);
    return items ? [sample(items, key)] : [{ line: LINE, message: FINDING, text: FINDING, file: 'CLAUDE.md' }];
  }
  if (type === 'integer' || type === 'number') {
    return LINE;
  }
  return type === 'boolean' ? true : textFor(key);
}

function answerFor(schema, status) {
  const parsed = typeof schema === 'string' ? JSON.parse(schema) : (schema ?? {});
  const answer = sample({ ...parsed, type: 'object' }, '');
  return { ...answer, status, detail: DETAIL };
}

function tempDir(t, prefix) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

function write(root, name, text) {
  const file = path.join(root, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const checksOf = (root) => runChecks({ root, only: ['context', 'coding-standards-doc'] }).checks;
const rowOf = (root, id) => checksOf(root).find((check) => check.id === id);

/** A repo with the docs and skills, whose reviews run the stand-in with the verdict `status`. */
function repo(t, { status = 'fail', health } = {}) {
  const root = tempDir(t, 'webui-review-');
  cpSync(FIXTURE, root, { recursive: true });
  for (const [name, text] of Object.entries(FILES)) {
    write(root, name, text);
  }
  for (const skill of SKILLS) {
    write(root, `.claude/skills/${skill}/SKILL.md`, `# ${skill}\n\n${markerOf(skill)}\n`);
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
      writeFileSync(answerFile, JSON.stringify(answerFor(ctx.schema, status)));
      return [cli, answerFile, runsFile];
    },
    costOf: () => ({ usd: COST, estimate: false }),
  });
  const prompts = () =>
    readFileSync(runsFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  record(root);
  return { root, prompts };
}

/** Records the real context checks of `root` as the health that the Web UI shows. */
function record(root) {
  const data = path.join(root, 'webui-data.json');
  const recorded = JSON.parse(readFileSync(data, 'utf8'));
  const checks = checksOf(root);
  recorded.health = { checks, score: 50, blocking: 0 };
  writeFileSync(data, JSON.stringify(recorded));
}

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('no process in this test');
};

let chrome = null;

async function launch() {
  const { chromium } = await import('playwright-core');
  const executablePath = process.env.CHROME_PATH;
  return chromium.launch({ headless: true, ...(executablePath ? { executablePath } : { channel: 'chrome' }) });
}

const HAS_PLAYWRIGHT = (() => {
  try {
    createRequire(import.meta.url).resolve('playwright-core');
    return true;
  } catch {
    return false;
  }
})();

const SKIP = HAS_PLAYWRIGHT
  ? await (chrome = launch()).then(
      () => false,
      (error) => `no browser can start: ${error.message.split('\n')[0]}`,
    )
  : 'playwright-core not installed';
const OPTIONS = { timeout: 90e3, skip: SKIP };

after(async () => {
  const browser = await chrome?.catch(() => null);
  await browser?.close();
});

/** The ready Health view of `root`, on its own server. */
async function open(t, root) {
  const home = tempDir(t, 'webui-review-home-');
  const server = await startServer({ root, port: 0, exec, spawn, home });
  t.after(() => server.close());
  await server.loaded();
  const browser = await chrome;
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8e3);
  await page.goto(`${server.url.replace(/\/$/u, '')}/#health`);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  await page.locator('[data-check="claude-md"]').waitFor();
  return page;
}

const reviewButton = (page, id) => page.locator(`[data-check="${id}"]`).getByRole('button', { name: /^\s*review\b/iu });

const cacheFile = (root) => path.join(root, '.claude', 'swarm', 'health-cache.json');

function cached(root) {
  try {
    return Object.keys(JSON.parse(readFileSync(cacheFile(root), 'utf8'))).length;
  } catch {
    return 0;
  }
}

/** Waits until the cache holds a verdict. A confirm dialog, if one asks, is confirmed. */
async function verdictStored(page, root, until = Date.now() + 20e3) {
  if (cached(root) > 0) {
    return;
  }
  assert.ok(Date.now() < until, 'the review stored no verdict in health-cache.json');
  const confirm = page.getByRole('dialog').getByRole('button', { name: /^\s*(review|run|confirm)\b/iu });
  if (await confirm.isVisible()) {
    await confirm.click();
  }
  await sleep(200);
  await verdictStored(page, root, until);
}

/** Clicks Review on the row `id` and waits for the stored verdict. */
async function review(t, env, id) {
  const page = await open(t, env.root);
  await reviewButton(page, id).click();
  await verdictStored(page, env.root);
}

void test('each context doc row and the coding standards row have a Review action', OPTIONS, async (t) => {
  const env = repo(t);
  const page = await open(t, env.root);
  for await (const id of ROWS) {
    assert.equal(await reviewButton(page, id).count(), 1, `Review on ${id}`);
  }
  assert.equal(env.prompts().length, 0, 'opening the view runs no review');
});

for (const [id, file, skill] of [
  ['claude-md', 'CLAUDE.md', 'writing-for-agents'],
  ['map-doc', 'MAP.md', 'codebase-design'],
  ['glossary', 'GLOSSARY.md', 'domain-modeling'],
  ['adr', '0001-keep-it', 'domain-modeling'],
  ['coding-standards-doc', 'coding-standards', 'setup-coding-standards'],
]) {
  void test(`Review on ${id} gives the agent the doc and the ${skill} skill`, OPTIONS, async (t) => {
    const env = repo(t);
    await review(t, env, id);
    const [prompt, ...more] = env.prompts();
    assert.equal(more.length, 0, 'one run');
    assert.ok(prompt.includes(markerOf(skill)), `the prompt holds the SKILL.md of ${skill}`);
    assert.ok(prompt.includes(file), `the prompt names or holds ${file}`);
  });
}

void test('health.reviewSkills in board.json replaces one mapping and keeps the others', OPTIONS, async (t) => {
  const health = { reviewSkills: { 'CLAUDE.md': 'custom-review' } };
  const env = repo(t, { health });
  await review(t, env, 'claude-md');
  const [rules] = env.prompts();
  assert.ok(rules.includes(markerOf('custom-review')), 'the override skill judges CLAUDE.md');
  assert.ok(!rules.includes(markerOf('writing-for-agents')), 'the replaced skill is gone');

  const other = repo(t, { health });
  await review(t, other, 'map-doc');
  assert.ok(other.prompts()[0].includes(markerOf('codebase-design')), 'MAP.md keeps its skill');
});

for (const [id, file, status] of [
  ['claude-md', 'CLAUDE.md', 'fail'],
  ['glossary', 'GLOSSARY.md', 'warn'],
  ['coding-standards-doc', 'docs/agents/coding-standards.md', 'fail'],
]) {
  void test(`runChecks gives the ${status} verdict on ${id} until the doc changes`, OPTIONS, async (t) => {
    const env = repo(t, { status });
    const fast = rowOf(env.root, id);
    assert.equal(fast.status, 'pass');
    await review(t, env, id);

    const judged = rowOf(env.root, id);
    assert.equal(judged.status, status);
    assert.ok(judged.detail.includes(DETAIL), `the detail is the verdict's: ${judged.detail}`);
    assert.equal(rowOf(env.root, 'map-doc').status, 'pass', 'another row keeps its fast status');

    const text = readFileSync(path.join(env.root, file), 'utf8');
    write(env.root, file, `${text}\nA new line.\n`);
    const changed = rowOf(env.root, id);
    assert.equal(changed.status, fast.status);
    assert.ok(!changed.detail.includes(DETAIL), `the fast detail is back: ${changed.detail}`);
  });
}

void test('the findings show under the row with the cost, and a line link opens the reader', OPTIONS, async (t) => {
  const env = repo(t);
  await review(t, env, 'claude-md');
  record(env.root);
  const page = await open(t, env.root);
  const row = page.locator('[data-check="claude-md"]');
  await row.getByText(FINDING).first().waitFor();
  assert.match(await row.innerText(), /\$\s?0\.03/u, 'the cost shows on the row');

  const name = new RegExp(`(?<!\\d)${LINE}(?!\\d)`, 'u');
  const link = row.getByRole('link', { name }).or(row.getByRole('button', { name }));
  await link.first().click();
  await page.waitForFunction(() => location.hash.startsWith('#health/docs'));
  await page.getByRole('heading', { name: 'Rules heading' }).waitFor();
  await page.waitForFunction((wanted) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (walker.currentNode.textContent.includes(wanted)) {
        const box = walker.currentNode.parentElement.getBoundingClientRect();
        return box.height > 0 && box.top < innerHeight && box.bottom > 0;
      }
    }
    return false;
  }, `Paragraph at line ${LINE}.`);
});

void test('the 5-minute tick runs no review', { timeout: 60e3 }, async (t) => {
  const env = repo(t);
  let at = 0;
  const checks = scheduleChecks({ root: env.root, exec: () => '', now: () => at, lock: async (_, run) => run() });
  for (let i = 0; i < 3; i += 1) {
    checks.tick();
    at += 5 * 60e3;
  }
  await sleep(1500);
  assert.equal(env.prompts().length, 0);
  assert.equal(existsSync(cacheFile(env.root)), false);
});
