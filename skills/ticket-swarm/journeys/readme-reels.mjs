#!/usr/bin/env node
// The reels of the README: one animated WebP per key story, built with ffmpeg from a capture's shots and clips.
//
//   node skills/ticket-swarm/journeys/readme-reels.mjs <capture dir> [out dir] [story...]
//
// Each step plays its clip at the times it was taken, then holds its shot. ffmpeg must be on the PATH.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The stories the README shows, in its order. */
export const STORIES = ['home', 'idea-to-merge', 'steer', 'insights', 'health', 'codebase', 'ui'];

/** How long a shot is held, in seconds. */
const HOLD = 1.6;

/** The width of a reel, in pixels. */
const WIDTH = 960;

/** The most steps a reel shows, so that it stays short. */
const MOST_STEPS = 9;

/**
 * The JPEG that stands for a shot: the concat demuxer cannot mix PNG and JPEG frames.
 * @param {string} shot
 * @returns {string}
 */
export function stillOf(shot) {
  return shot.replace(/\.png$/u, '.reel.jpg');
}

/**
 * The text of an ffmpeg concat list for `journey`: each frame of a step's clip for the time to the next, then the
 * still of its shot for `HOLD`.
 * @param {{ steps: { shot?: string, clip?: { file: string, at: number }[] }[] }} journey
 * @param {string} dir the story's folder
 * @returns {string}
 */
export function concatList(journey, dir) {
  const lines = [];
  const add = (file, seconds) => {
    const path = join(dir, file).replaceAll('\\', '/').replaceAll("'", "'\\''");
    lines.push(`file '${path}'`, `duration ${seconds.toFixed(3)}`);
  };
  const steps = journey.steps.filter((step) => step.shot).slice(0, MOST_STEPS);
  for (const step of steps) {
    const clip = step.clip ?? [];
    clip.forEach((frame, n) => {
      const next = clip[n + 1]?.at ?? frame.at + 100;
      add(frame.file, Math.max(next - frame.at, 40) / 1000);
    });
    add(stillOf(step.shot), HOLD);
  }
  // The concat demuxer drops the duration of the last entry unless the file is named again.
  lines.push(lines.at(-2));
  return `ffconcat version 1.0\n${lines.join('\n')}\n`;
}

/**
 * Write the reel of one story.
 * @param {string} dir the story's folder in a capture
 * @param {string} out the WebP to write
 */
function reel(dir, out) {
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
  writeFileSync(list, concatList(journey, dir));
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
    reel(resolve(from, story), out);
    console.log(`${story}: ${(statSync(out).size / 1024).toFixed(0)} KiB`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main();
}
