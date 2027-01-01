import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { closeBrowser, launchBrowser } from './browser.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const JOURNEYS = path.join(HERE, '..', 'journeys');
const TARGET = 'web-mobile';
const MINUTES = 20;

export const WALKS = {
  both: { films: true, themes: ['dark', 'light'], stories: ['answer', 'question', 'deny', 'allow-tray', 'codebase', 'lanes'] },
  plan: {
    themes: ['dark'],
    stories: [
      'home',
      'idea-to-merge',
      'plan',
      'grill',
      'steer',
      'orbit',
      'paused',
      'stopped',
      'sign-off',
      'landing',
      'deny-inbox',
      'draft-map',
      'draft-ui',
      'draft-ux',
      'run-settings',
    ],
  },
  views: {
    themes: ['dark'],
    stories: ['remote', 'tour', 'inspect', 'insights', 'pipeline', 'agents-settings', 'health', 'machines', 'ui', 'keys'],
  },
};

export const storyIds = () =>
  readdirSync(path.join(JOURNEYS, 'stories'))
    .filter((file) => file.endsWith('.mjs'))
    .map((file) => file.slice(0, -'.mjs'.length));

const REASON = /\bkeyboard\b|\bat the PC\b/iu;

export function gapsOf(journey) {
  const story = journey?.id ?? journey?.story ?? '?';
  const gap = (step, kind, why) => ({ story, step: step.id, kind, why });
  return (journey?.steps ?? []).flatMap((step) => {
    if (step.failed) {
      return gap(step, 'failed', String(step.failed));
    }
    if (step.diverged) {
      return gap(step, 'diverged', step.diverged.why ?? JSON.stringify(step.diverged));
    }
    if (step.unreached) {
      return gap(step, 'unreached', step.behind ? `not reached after step ${step.behind}` : 'not reached');
    }
    if (step.none && !REASON.test(step.none)) {
      return gap(step, 'left out', step.none);
    }
    return [];
  });
}

export async function skipReason() {
  try {
    createRequire(import.meta.url).resolve('playwright-core');
  } catch {
    return 'playwright-core not installed';
  }
  let chrome = null;
  try {
    chrome = await launchBrowser();
    return false;
  } catch (error) {
    return `no browser can start: ${error.message.split('\n')[0]}`;
  } finally {
    await closeBrowser(chrome);
  }
}

function capture(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(JOURNEYS, 'capture.mjs'), ...args], {
      windowsHide: true,
      timeout: (MINUTES - 1) * 60e3,
    });
    let said = '';
    let broke = [];
    const keep = (chunk) => {
      const text = String(chunk);
      broke = [...broke, ...text.split('\n').filter((line) => / step [\w-]+: (?:diverged|FAILED)/u.test(line))];
      said = (said + text).slice(-5000);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, said, broke }));
  });
}

async function problemsOf(out, theme, name) {
  const file = path.join(out, 'variants', `${TARGET}-${theme}`, name, 'journey.json');
  if (!existsSync(file)) {
    return [`${theme} / ${name}: no journey.json`];
  }
  const journey = JSON.parse(readFileSync(file, 'utf8'));
  const story = (await import(pathToFileURL(path.join(JOURNEYS, 'stories', `${name}.mjs`)).href)).default;
  const count = journey.steps?.length ?? 0;
  return [
    ...(count < story.steps.length ? [`${theme} / ${name}: ${count} steps, the story has ${story.steps.length}`] : []),
    ...gapsOf({ ...journey, id: name }).map((gap) => `${theme} / ${gap.story} / step ${gap.step}: ${gap.kind}, ${gap.why}`),
  ];
}

export const WALK_MS = MINUTES * 60e3;

export async function walkOnPhone(t, { themes, stories, films = false }) {
  const out = mkdtempSync(path.join(tmpdir(), 'phone-walk-'));
  t.after(() => rmSync(out, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const real = path.join(HERE, '..', '..', '..', '.claude', 'journeys');
  const before = existsSync(real);
  const theme = themes.length === 1 ? ['--theme', themes[0]] : [];
  const shots = films ? [] : ['--no-clips'];
  const { code, said, broke } = await capture([...stories, '--target', TARGET, ...theme, ...shots, '--out', out]);
  assert.equal(code, 0, `capture ended with ${code}; its output ended:\n${said}`);
  const each = themes.flatMap((one) => stories.map((name) => problemsOf(out, one, name)));
  const problems = (await Promise.all(each)).flat();
  assert.deepEqual(problems, [], `gaps on Mobile web:\n${[...problems, ...broke].join('\n')}`);
  assert.equal(existsSync(real), before, 'the walk wrote nothing in .claude/journeys');
}
