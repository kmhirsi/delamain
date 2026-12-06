// The unit picker of the Agents view and the unit edits (#211): an edit made with a unit picked becomes that
// unit's diff in `profiles`, and the base `stages` stay. `docs/PIPELINE.md` 3.4.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from './webui-server.mjs';
import { DEFAULT_PIPELINE } from '../runner/pipeline.mjs';
// A namespace import: a missing export then fails its own test, not the whole file.
import * as draftModule from './v2/pipeline-draft.mjs';

const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'webui');
const AGENTS = ['swarm-coder', 'swarm-tester', 'swarm-merger', 'swarm-reviewer', 'ui-reviewer'];
const ABOUT = 'Screens that a person looks at';
const UI_REVIEW = { id: 'ui-review', kind: 'review', agents: [{ role: 'eyes', agent: 'ui-reviewer' }], fail: 'hard' };

const stageOf = (p, id) => p.stages.find((s) => s.id === id);

/** The default pipeline with two reviewers and the unit `ui`, which has `changes`. */
function pipelineWith(changes = {}) {
  const p = structuredClone(DEFAULT_PIPELINE);
  stageOf(p, 'review').agents.push({ role: 'second', agent: 'swarm-reviewer' });
  p.profiles = { ui: { about: ABOUT, ...changes } };
  return p;
}

// ---- The model ----

/** `value` as text, also when it holds a Map or a Set. */
const asText = (value) =>
  JSON.stringify(value, (_, v) => (v instanceof Map || v instanceof Set ? [...v] : v)) ?? 'undefined';

const CHANGES = {
  add: [{ after: 'review', stage: UI_REVIEW }],
  drop: ['gates'],
  agents: { review: [{ role: 'extra', agent: 'ui-reviewer' }] },
  stages: { review: { splitAbove: 77 } },
};

void test('unitFlow gives the resolved stages of the unit', () => {
  const p = pipelineWith(CHANGES);
  const before = structuredClone(p);
  const { stages } = draftModule.unitFlow(p, 'ui');
  const ids = stages.map((s) => s.id).filter((id) => id !== 'gates');
  assert.deepEqual(ids, ['build', 'merge', 'review', 'ui-review', 'land']);
  const review = stages.find((s) => s.id === 'review');
  assert.equal(review.splitAbove, 77);
  assert.ok(review.agents.some((a) => a.role === 'extra'));
  assert.deepEqual(p, before, 'the pipeline does not change');
});

void test('unitFlow marks what the unit adds and drops', () => {
  const p = pipelineWith(CHANGES);
  p.profiles.plain = { about: 'No change' };
  const changed = asText(draftModule.unitFlow(p, 'ui').marks);
  const plain = asText(draftModule.unitFlow(p, 'plain').marks);
  assert.notEqual(changed, 'undefined');
  assert.notEqual(changed, plain);
});

/** The unit `ui` after `edit`; the base stages and the given pipeline must stay as they were. */
function diffOf(edit) {
  const p = pipelineWith();
  const before = structuredClone(p);
  const out = draftModule.unitEdit(p, 'ui', edit);
  assert.deepEqual(out.stages, before.stages, 'the base stages do not change');
  assert.deepEqual(p, before, 'the given pipeline does not change');
  const { about, ...diff } = out.profiles.ui;
  assert.equal(about, ABOUT);
  return diff;
}

void test('unitEdit writes an added stage as add', () => {
  const diff = diffOf({ op: 'addStage', kind: 'review' });
  assert.deepEqual(Object.keys(diff), ['add']);
  assert.equal(diff.add.length, 1);
  assert.equal(diff.add[0].after, 'review');
  assert.equal(diff.add[0].stage.kind, 'review');
});

void test('unitEdit writes a removed base stage as drop', () => {
  assert.deepEqual(diffOf({ op: 'removeStage', id: 'gates' }), { drop: ['gates'] });
});

void test('unitEdit writes an added agent as agents', () => {
  const diff = diffOf({ op: 'addAgent', stage: 'review' });
  assert.deepEqual(Object.keys(diff), ['agents']);
  assert.equal(diff.agents.review.length, 1);
  assert.ok(diff.agents.review[0].role);
});

void test('unitEdit writes a removed base agent as remove', () => {
  assert.deepEqual(diffOf({ op: 'removeAgent', stage: 'review', role: 'second' }), { remove: ['second'] });
});

void test('unitEdit writes a changed setting as stages', () => {
  const diff = diffOf({ op: 'set', stage: 'review', key: 'splitAbove', value: 100 });
  assert.deepEqual(diff, { stages: { review: { splitAbove: 100 } } });
});

// ---- The page ----

const HAS_PLAYWRIGHT = (() => {
  try {
    createRequire(import.meta.url).resolve('playwright-core');
    return true;
  } catch {
    return false;
  }
})();

async function launch() {
  const { chromium } = await import('playwright-core');
  const executablePath = process.env.CHROME_PATH;
  return chromium.launch({ headless: true, ...(executablePath ? { executablePath } : { channel: 'chrome' }) });
}

let chrome = null;
const SKIP = HAS_PLAYWRIGHT
  ? await (chrome = launch()).then(
      () => false,
      (error) => `no browser can start: ${error.message.split('\n')[0]}`,
    )
  : 'playwright-core not installed';

after(async () => {
  const browser = await chrome?.catch(() => null);
  await browser?.close();
});

const exec = async () => {
  await Promise.resolve();
  return { code: 0, out: '' };
};
const spawn = () => {
  throw new Error('the test starts no process');
};

const fileOf = (root) => path.join(root, 'docs', 'agents', 'pipeline.json');
const saved = (root) => JSON.parse(readFileSync(fileOf(root), 'utf8'));

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'webui-pipeline-units-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

/** The Agents view on a repo whose pipeline file is `pipeline`. */
async function open(t, pipeline, viewport = { width: 1440, height: 900 }) {
  const root = tempDir(t);
  const home = tempDir(t);
  cpSync(FIXTURE, root, { recursive: true });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  mkdirSync(path.join(root, '.claude', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ repo: 'o/r', swarm: {} }));
  for (const name of AGENTS) {
    writeFileSync(path.join(root, '.claude', 'agents', `${name}.md`), `---\nname: ${name}\n---\n`);
  }
  writeFileSync(fileOf(root), `${JSON.stringify(pipeline, null, 2)}\n`);
  const server = await startServer({ root, port: 0, exec, spawn, home });
  t.after(() => server.close());
  await server.loaded();
  const browser = await chrome;
  const context = await browser.newContext({ viewport });
  t.after(() => context.close());
  const page = await context.newPage();
  // A busy machine renders slowly: the waits allow for it, within the time of a test.
  page.setDefaultTimeout(20e3);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${server.url.replace(/\/$/u, '')}/#agents`);
  await node(page, 'build').waitFor();
  return { page, root, errors };
}

/** The node of the stage `id` in the round flow of the editor. */
const node = (page, id) => page.getByRole('button', { name: new RegExp(`Settings of the ${id} stage`, 'iu') }).first();

/** The picker, as a select or as a set of radios, tabs or buttons: picks the entry that starts with `name`. */
async function pick(page, name) {
  const start = new RegExp(String.raw`^\s*${name}(?![\w-])`, 'iu');
  const select = page.locator('select').filter({ has: page.locator('option', { hasText: /^\s*Default/u }) });
  const others = page
    .getByRole('radio', { name: start })
    .or(page.getByRole('tab', { name: start }))
    .or(page.getByRole('button', { name: start }));
  await select.or(others).first().waitFor();
  if ((await select.count()) > 0) {
    const options = await select
      .first()
      .locator('option')
      .evaluateAll((all) => all.map((o) => ({ value: o.value, text: o.textContent })));
    const option = options.find((o) => start.test(o.text));
    assert.ok(option, `the picker offers ${name}`);
    await select.first().selectOption(option.value);
  } else {
    await others.first().click();
  }
}

/** Polls `read` until `ok(value)` holds, for 15 s at most; returns the last value. */
async function until(read, ok, end = Date.now() + 15e3) {
  const value = await read();
  if (ok(value) || Date.now() >= end) {
    return value;
  }
  await sleep(50);
  return until(read, ok, end);
}

const saveButton = (page) => page.getByRole('button', { name: /^Save…$/u });

/** Waits until the text of the file is not `before`, for `tries` times 50 ms at most. */
async function written(root, before, tries = 100) {
  if (tries > 0 && readFileSync(fileOf(root), 'utf8') === before) {
    await sleep(50);
    await written(root, before, tries - 1);
  }
}

/** Saves through the diff dialog, and returns the file after it changed. */
async function save(page, root) {
  const before = readFileSync(fileOf(root), 'utf8');
  await saveButton(page).click();
  await page.getByRole('button', { name: 'Save file' }).click();
  await written(root, before);
  assert.notEqual(readFileSync(fileOf(root), 'utf8'), before, 'the save writes the file');
  return saved(root);
}

/** True when `locator`, a part of it or a box around it is struck through. */
const struck = (locator) =>
  locator.evaluate((el) => {
    const around = [];
    for (let e = el; e; e = e.parentElement) {
      around.push(e);
    }
    return [...around, ...el.querySelectorAll('*')].some((e) =>
      getComputedStyle(e).textDecorationLine.includes('line-through'),
    );
  });

const browserTest = (name, fn) => void test(name, { timeout: 120e3, skip: SKIP }, fn);

for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  browserTest(`at ${width}px the picker offers Default, each unit with its about, and New unit`, async (t) => {
    const { page, errors } = await open(t, pipelineWith(), { width, height });
    await pick(page, 'ui');
    const html = await until(
      () => page.content(),
      (h) => new RegExp(ABOUT, 'u').test(h) && /New unit/u.test(h),
    );
    assert.match(html, new RegExp(ABOUT, 'u'));
    assert.match(html, /New unit/u);
    await pick(page, 'Default');
    assert.deepEqual(errors, []);
  });
}

browserTest('a review stage added with ui picked is saved as profiles.ui.add', async (t) => {
  const base = pipelineWith();
  const { page, root, errors } = await open(t, base);
  await pick(page, 'ui');
  await page.getByRole('button', { name: 'Add review stage' }).click();
  const file = await save(page, root);
  assert.deepEqual(file.stages, base.stages);
  assert.equal(file.profiles.ui.add.length, 1);
  assert.equal(file.profiles.ui.add[0].after, 'review');
  assert.equal(file.profiles.ui.add[0].stage.kind, 'review');
  assert.equal(file.profiles.ui.about, ABOUT);
  assert.deepEqual(errors, []);
});

browserTest('an added stage is marked as added, and only for its unit', async (t) => {
  const { page } = await open(t, pipelineWith({ add: [{ after: 'review', stage: UI_REVIEW }] }));
  await node(page, 'review').waitFor();
  assert.equal(await node(page, 'ui-review').count(), 0, 'Default does not draw it');
  await pick(page, 'ui');
  const added = node(page, 'ui-review');
  await added.waitFor();
  const said = await until(
    () => added.evaluate((el) => `${el.getAttribute('aria-label')} ${el.title} ${el.textContent}`),
    (text) => /added/iu.test(text),
  );
  assert.match(said, /added/iu);
});

browserTest('a removed base stage is saved as drop, shows struck through and can be restored', async (t) => {
  const base = pipelineWith();
  const { page, root } = await open(t, base);
  await pick(page, 'ui');
  await node(page, 'gates').click();
  await page.getByRole('button', { name: /remove stage|drop stage/iu }).click();
  const file = await save(page, root);
  assert.deepEqual(file.stages, base.stages);
  assert.deepEqual(file.profiles.ui.drop, ['gates']);
  const gone = page
    .getByText(/^gates$/u)
    .or(node(page, 'gates'))
    .first();
  await gone.waitFor();
  assert.ok(await until(() => struck(gone), Boolean), 'the dropped stage is struck through');
  const restore = page.getByRole('button', { name: /restore/iu }).first();
  if (!(await until(() => restore.isVisible(), Boolean))) {
    await gone.click();
  }
  await restore.click();
  const restored = await save(page, root);
  assert.ok(!restored.profiles.ui.drop?.length);
  assert.deepEqual(restored.stages, base.stages);
});

browserTest('a unit with no review stage shows the error and blocks the save', async (t) => {
  const { page, root } = await open(t, pipelineWith());
  const before = readFileSync(fileOf(root), 'utf8');
  await pick(page, 'ui');
  await node(page, 'review').click();
  await page.getByRole('button', { name: /remove stage|drop stage/iu }).click();
  await page
    .getByText(/no "review" stage/u)
    .first()
    .waitFor();
  assert.equal(await until(() => saveButton(page).isDisabled(), Boolean), true);
  assert.equal(readFileSync(fileOf(root), 'utf8'), before);
});

browserTest('an agent added with a unit picked is saved as profiles.ui.agents', async (t) => {
  const base = pipelineWith();
  const { page, root } = await open(t, base);
  await pick(page, 'ui');
  await node(page, 'review').click();
  await page.getByRole('button', { name: 'Add agent' }).click();
  const file = await save(page, root);
  assert.deepEqual(file.stages, base.stages);
  assert.equal(file.profiles.ui.agents.review.length, 1);
  assert.ok(file.profiles.ui.agents.review[0].role);
});

browserTest('a base agent removed with a unit picked is saved as profiles.ui.remove', async (t) => {
  const base = pipelineWith();
  const { page, root } = await open(t, base);
  await pick(page, 'ui');
  await node(page, 'review').click();
  await page.getByRole('button', { name: 'Remove agent' }).nth(1).click();
  const file = await save(page, root);
  assert.deepEqual(file.stages, base.stages);
  assert.deepEqual(file.profiles.ui.remove, ['second']);
});

browserTest('a setting changed with a unit picked is saved as profiles.ui.stages', async (t) => {
  const base = pipelineWith();
  const { page, root } = await open(t, base);
  await pick(page, 'ui');
  await node(page, 'review').click();
  await page.getByLabel(/split a diff/iu).fill('100');
  const file = await save(page, root);
  assert.deepEqual(file.stages, base.stages);
  assert.equal(file.profiles.ui.stages.review.splitAbove, 100);
});

browserTest('the inspector sets the model and effort of an agent; blank leaves the ladder', async (t) => {
  const { page, root } = await open(t, pipelineWith());
  await node(page, 'build').click();
  const model = page.getByRole('combobox', { name: /\bmodel\b/iu }).first();
  const effort = page.getByRole('combobox', { name: /\beffort\b/iu }).first();
  await model.waitFor();
  await effort.waitFor();
  assert.equal(
    await until(
      () => model.inputValue(),
      (v) => v === '',
    ),
    '',
  );
  assert.equal(
    await until(
      () => effort.inputValue(),
      (v) => v === '',
    ),
    '',
  );
  await model.selectOption('opus');
  await effort.selectOption('high');
  const set = stageOf(await save(page, root), 'build').agents[0];
  assert.equal(set.model, 'opus');
  assert.equal(set.effort, 'high');
  // Wait for the page to settle on the saved file before the next change.
  assert.equal(await until(() => saveButton(page).isDisabled(), Boolean), true);
  assert.equal(
    await until(
      () => model.inputValue(),
      (v) => v === 'opus',
    ),
    'opus',
  );
  assert.equal(
    await until(
      () => effort.inputValue(),
      (v) => v === 'high',
    ),
    'high',
  );
  await model.selectOption('');
  await effort.selectOption('');
  assert.equal(await until(() => saveButton(page).isEnabled(), Boolean), true);
  const blank = stageOf(await save(page, root), 'build').agents[0];
  assert.ok(!('model' in blank) && !('effort' in blank));
});

browserTest('the inspector sets who works again and what is checked again for a check stage', async (t) => {
  const { page, root } = await open(t, pipelineWith());
  await node(page, 'review').click();
  await page.getByRole('textbox', { name: /who works/iu }).fill('all-workers');
  await page.getByRole('combobox', { name: /checks that run again/iu }).selectOption('from-failed');
  const { back } = stageOf(await save(page, root), 'review');
  assert.deepEqual(back, { who: 'all-workers', recheck: 'from-failed' });
});

browserTest('a ladder key set with a unit picked is saved in that unit', async (t) => {
  const base = pipelineWith();
  const { page, root } = await open(t, base);
  await pick(page, 'ui');
  await page.getByRole('button', { name: 'Unit settings' }).click();
  await page
    .getByLabel(/soft ?fails/iu)
    .first()
    .fill('3');
  const file = await save(page, root);
  assert.equal(file.profiles.ui.ladder.softFailsPerTier, 3);
  assert.deepEqual(file.ladder, base.ladder);
});

browserTest('New unit takes a name, about and when', async (t) => {
  const base = pipelineWith();
  const { page, root } = await open(t, base);
  await pick(page, 'New unit');
  await page.getByRole('textbox', { name: /^name/iu }).fill('db');
  await page.getByRole('textbox', { name: /^about/iu }).fill('Tables and queries');
  await page.getByRole('textbox', { name: /^when/iu }).fill('database');
  const confirm = page.getByRole('button', { name: /^(add|create)( unit)?$/iu });
  if ((await confirm.count()) > 0) {
    await confirm.first().click();
  }
  const file = await save(page, root);
  assert.equal(file.profiles.db.about, 'Tables and queries');
  assert.equal(file.profiles.db.when, 'database');
  assert.deepEqual(file.profiles.ui, base.profiles.ui);
  assert.deepEqual(file.stages, base.stages);
});

/** What a person sees of the field around `control`: its frame, fill and text colour, not those of the control. */
async function lookOfField(page, control) {
  await control.waitFor();
  await page.mouse.move(0, 0);
  return control.evaluate((el) => {
    const field = el.parentElement;
    return [field, ...[...field.children].filter((child) => child !== el)]
      .filter((e) => e.textContent.trim())
      .map((e) => {
        const s = getComputedStyle(e);
        // `prefix` is `outline` or `border<Side>`; a line of no width or style is not seen.
        const line = (prefix) =>
          s[`${prefix}Style`] === 'none' || Number.parseFloat(s[`${prefix}Width`]) === 0
            ? 'none'
            : `${s[`${prefix}Style`]} ${s[`${prefix}Width`]} ${s[`${prefix}Color`]}`;
        const sides = ['Top', 'Right', 'Bottom', 'Left'].map((side) => line(`border${side}`));
        const outline = line('outline');
        return [...sides, outline, s.boxShadow, s.backgroundColor, s.color].join('|');
      })
      .join('\n');
  });
}

browserTest('the error for no review stage marks the field of the dropped stage', async (t) => {
  const { page } = await open(t, pipelineWith());
  await pick(page, 'ui');
  const remove = page.getByRole('button', { name: /remove stage|drop stage/iu });
  const restore = page.getByRole('button', { name: /restore stage/iu });
  await node(page, 'gates').click();
  await remove.click();
  const valid = await lookOfField(page, restore);
  await restore.click();
  await node(page, 'review').click();
  await remove.click();
  await page
    .getByText(/no "review" stage/u)
    .first()
    .waitFor();
  assert.notEqual(
    await until(
      () => lookOfField(page, restore),
      (look) => look !== valid,
    ),
    valid,
    'the field looks invalid',
  );
});

browserTest('the error for a stage with no agent marks the removed agents and blocks the save', async (t) => {
  const { page } = await open(t, pipelineWith());
  await pick(page, 'ui');
  await node(page, 'review').click();
  // One removed agent each: the mark may be on either of them.
  const restores = page.getByRole('complementary', { name: 'Inspector' }).getByRole('button', { name: /^Restore / });
  await page.getByRole('button', { name: 'Remove agent' }).nth(1).click();
  const valid = await lookOfField(page, restores);
  await page.getByRole('button', { name: 'Remove agent' }).first().click();
  await page
    .getByText(/with no agent/u)
    .first()
    .waitFor();
  assert.equal(await until(() => saveButton(page).isDisabled(), Boolean), true);
  const looks = await until(
    async () => Promise.all((await restores.all()).map((restore) => lookOfField(page, restore))),
    (all) => all.length === 2 && all.some((look) => look !== valid),
  );
  assert.equal(looks.length, 2);
  assert.ok(
    looks.some((look) => look !== valid),
    'a field of the removed agents looks invalid',
  );
});

browserTest('a review stage added on Default after one added in a unit keeps the unit valid', async (t) => {
  const { page, root, errors } = await open(t, pipelineWith());
  await pick(page, 'ui');
  await page.getByRole('button', { name: 'Add review stage' }).click();
  await pick(page, 'Default');
  await page.getByRole('button', { name: 'Add review stage' }).click();
  assert.equal(
    await until(
      () => saveButton(page).isDisabled(),
      (v) => !v,
    ),
    false,
  );
  const file = await save(page, root);
  const stages = [...file.stages, ...file.profiles.ui.add.map((entry) => entry.stage)];
  const ids = stages.map((s) => s.id);
  const roles = stages.flatMap((s) => (s.agents ?? []).map((a) => a.role));
  assert.equal(new Set(ids).size, ids.length, `each stage id is used once: ${ids.join(', ')}`);
  assert.equal(new Set(roles).size, roles.length, `each role is used once: ${roles.join(', ')}`);
  assert.deepEqual(errors, []);
});

browserTest('an agent added on Default after one added in a unit keeps the unit valid', async (t) => {
  const { page, root, errors } = await open(t, pipelineWith());
  await pick(page, 'ui');
  await node(page, 'review').click();
  await page.getByRole('button', { name: 'Add agent' }).click();
  await pick(page, 'Default');
  await node(page, 'review').click();
  await page.getByRole('button', { name: 'Add agent' }).click();
  assert.equal(
    await until(
      () => saveButton(page).isDisabled(),
      (v) => !v,
    ),
    false,
  );
  const file = await save(page, root);
  const roles = [...file.stages.flatMap((s) => s.agents ?? []), ...file.profiles.ui.agents.review].map((a) => a.role);
  assert.equal(new Set(roles).size, roles.length, `each role is used once: ${roles.join(', ')}`);
  assert.deepEqual(errors, []);
});
