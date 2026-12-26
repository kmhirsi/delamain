#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const STORIES = [
  'home',
  'grill',
  'idea-to-merge',
  'steer',
  'orbit',
  'insights',
  'health',
  'machines',
  'codebase',
  'ui',
  'draft-map',
  'draft-ux',
  'draft-ui',
];

const HOLD = 1.6;

const WIDTH = 960;

const MOST_STEPS = 9;

const WHOLE = new Set(['grill', 'idea-to-merge']);

const MOST_CLIP_MS = 4000;

export function stillOf(shot) {
  return shot.replace(/\.png$/u, '.reel.jpg');
}

export function concatList(journey, dir, most = MOST_STEPS) {
  const lines = [];
  const add = (file, seconds) => {
    const path = join(dir, file).replaceAll('\\', '/').replaceAll("'", "'\\''");
    lines.push(`file '${path}'`, `duration ${seconds.toFixed(3)}`);
  };
  const steps = journey.steps.filter((step) => step.shot).slice(0, most);
  for (const step of steps) {
    const whole = step.clip ?? [];
    const span = (whole.at(-1)?.at ?? 0) - (whole[0]?.at ?? 0);
    const speed = Math.max(1, span / MOST_CLIP_MS);
    const clip = whole.filter((_, n) => n % Math.ceil(speed) === 0);
    clip.forEach((frame, n) => {
      const next = clip[n + 1]?.at ?? frame.at + 100;
      add(frame.file, Math.max((next - frame.at) / speed, 40) / 1000);
    });
    add(stillOf(step.shot), HOLD);
  }
  lines.push(lines.at(-2));
  return `ffconcat version 1.0\n${lines.join('\n')}\n`;
}

function reel(dir, out, most) {
  const journey = JSON.parse(readFileSync(join(dir, 'journey.json'), 'utf8'));
  for (const step of journey.steps.filter((one) => one.shot)) {
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-i',
      join(dir, step.shot),
      '-q:v',
      '2',
      '-pix_fmt',
      'yuvj420p',
      join(dir, stillOf(step.shot)),
    ]);
  }
  const list = join(dir, 'reel.ffconcat');
  writeFileSync(list, concatList(journey, dir, most));
  const filter = `fps=12,scale=${WIDTH}:-1:flags=lanczos`;
  const webp = ['-c:v', 'libwebp_anim', '-lossless', '0', '-quality', '55', '-compression_level', '6', '-loop', '0'];
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-vf', filter, ...webp, out], {
    stdio: 'inherit',
  });
}

function main() {
  const [from, to = 'docs/reels', ...only] = process.argv.slice(2);
  if (!from) {
    console.error('usage: readme-reels.mjs <capture dir> [out dir] [story...]');
    process.exit(2);
  }
  mkdirSync(to, { recursive: true });
  for (const story of only.length > 0 ? only : STORIES) {
    const out = resolve(to, `${story}.webp`);
    reel(resolve(from, story), out, WHOLE.has(story) ? Infinity : MOST_STEPS);
    console.log(`${story}: ${(statSync(out).size / 1024).toFixed(0)} KiB`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main();
}
