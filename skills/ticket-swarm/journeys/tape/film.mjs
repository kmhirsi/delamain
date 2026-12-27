#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';
import { STORIES } from './film-stories.mjs';
import { startTape } from './play.mjs';

const RUN = path.join(import.meta.dirname, 'samples', 'remote-run.tape');
const REELS = path.resolve(import.meta.dirname, '..', '..', '..', '..', 'docs', 'reels');
const WAIT_MS = 30_000;
const DRAG_MS = 24;
const TRAVEL_MS = 660;
const EDGE = 20;
const DRAWN_BY_GPU = ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
const SCREENS = {
  pc: { app: { width: 1240, height: 760 }, scale: 1.5, out: 1080, fps: 15 },
  phone: { app: { width: 390, height: 780 }, scale: 2, out: 460, fps: 15 },
};

const HELP = `film.mjs: the reels of the README, filmed from the recorded run
  film.mjs [story…] [--out <folder>] [--theme <dark | light>] [--mp4] [--quality <1 to 100>]
  Every story becomes a webp; --mp4 also writes an mp4.
  Stories: ${Object.keys(STORIES).join(', ')}. ffmpeg must be on the PATH.`;

export function framesList(frames, end) {
  const lines = frames.map(({ file, t }, i) => {
    const next = frames[i + 1]?.t ?? end;
    return `file '${file}'\nduration ${Math.max(0.001, next - t).toFixed(4)}`;
  });
  return `ffconcat version 1.0\n${lines.join('\n')}\nfile '${frames.at(-1).file}'\n`;
}

export function filmClock(real) {
  let from = real;
  let past = 0;
  let speed = 1;
  const at = (t) => past + Math.max(0, t - from) / speed;
  return {
    at,
    held: () => speed === Infinity,
    run: (next, t) => {
      past = at(t);
      from = t;
      speed = next;
    },
  };
}

const seconds = () => Date.now() / 1000;

async function record(page, dir, clock) {
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId });
    if (clock.held()) {
      return;
    }
    const file = `${String(frames.length).padStart(5, '0')}.jpg`;
    frames.push({ file, t: clock.at(metadata.timestamp) });
    writeFileSync(path.join(dir, file), Buffer.from(data, 'base64'));
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 });
  return async () => {
    await cdp.send('Page.stopScreencast');
    writeFileSync(path.join(dir, 'frames.txt'), framesList(frames, clock.at(seconds())));
  };
}

function directing(page) {
  const app = page.frameLocator('#app');
  const film = (name, ...values) => page.evaluate(([act, given]) => globalThis.film[act](...given), [name, values]);
  const wait = (ms) => page.waitForTimeout(ms);
  async function to(target) {
    await target.waitFor({ timeout: WAIT_MS });
    const box = await target.boundingBox();
    const at = [box.x + Math.min(box.width / 2, 140), box.y + box.height / 2];
    await film('point', at);
    await wait(TRAVEL_MS);
    await page.mouse.move(...at);
    return at;
  }
  async function press(target) {
    const at = await to(target);
    await film('press');
    await wait(130);
    await page.mouse.click(...at);
  }
  async function drag(target, stops) {
    const { x, y, width, height } = await target.boundingBox();
    const at = (share) => [x + width * share, y + height / 2];
    const [first] = stops;
    await film('point', at(first));
    await wait(TRAVEL_MS);
    await page.mouse.move(...at(first));
    await page.mouse.down();
    await film('hold', true);
    for await (const share of stops.slice(1)) {
      await film('point', at(share));
      await page.mouse.move(...at(share));
      await wait(DRAG_MS);
    }
    await page.mouse.up();
    await film('hold', false);
  }
  return {
    app,
    wait,
    to,
    drag,
    press,
    keys: page.keyboard,
    say: (text) => film('say', text),
    look: (view) => film('look', view),
    card: (words) => film('card', words),
    clean: () =>
      app.locator('body').evaluate((body) => {
        const quiet = document.createElement('style');
        quiet.textContent = '.toasts { display: none }';
        body.append(quiet);
      }),
    chapter: (name, options) => film('chapter', name, options),
    visit: (hash) =>
      app.locator('body').evaluate((body, place) => {
        body.ownerDocument.defaultView.location.hash = place;
      }, hash),
    async lapse({ from, to: last, ms }) {
      for await (const moment of Array.from({ length: last - from + 1 }, (_, i) => from + i)) {
        await film('moment', moment);
        await wait(ms);
      }
    },
  };
}

const ffmpeg = (args) =>
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit', windowsHide: true });

const WEBP = ['-c:v', 'libwebp_anim', '-compression_level', '4', '-loop', '0'];
const MP4 = ['-c:v', 'libx264', '-crf', '19', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];
const sized = (width) => `scale=${width}:-2:flags=lanczos`;

function encode(dir, out, { screen, mp4, quality }) {
  const frames = ['-f', 'concat', '-safe', '0', '-i', path.join(dir, 'frames.txt'), '-vf'];
  ffmpeg([...frames, `fps=${screen.fps},${sized(screen.out)}`, ...WEBP, '-quality', String(quality), `${out}.webp`]);
  if (mp4) {
    ffmpeg([...frames, `fps=30,${sized(screen.out * 1.5)}`, ...MP4, `${out}.mp4`]);
  }
}

export async function shoot(browser, name, { out, theme = 'dark', mp4 = false, quality = 60 }) {
  const { screen: kind = 'pc', still = false, play } = STORIES[name];
  const screen = SCREENS[kind];
  const phone = kind === 'phone';
  const dir = mkdtempSync(path.join(tmpdir(), 'delamain-film-'));
  const tape = await startTape(RUN, { demo: true });
  const rim = phone ? 2 * EDGE : 0;
  const context = await browser.newContext({
    viewport: { width: screen.app.width + 2 * EDGE + rim, height: screen.app.height + 2 * EDGE + rim },
    deviceScaleFactor: screen.scale,
    colorScheme: theme,
    ...(phone && { isMobile: true, hasTouch: true }),
  });
  try {
    const page = await context.newPage();
    await page.route(
      (url) => url.pathname === '/plan' && !url.search,
      (route) => route.fulfill({ json: { sessions: [] } }),
    );
    const clock = filmClock(seconds());
    const speed = (times) => clock.run(times, seconds());
    await page.exposeFunction('filmCut', (on) => speed(on ? Infinity : 1));
    await page.goto(`${tape.url}?film`);
    await page.waitForFunction(() => globalThis.film);
    await page.evaluate((size) => globalThis.film.size(size), { ...screen.app, phone });
    let stop = null;
    const roll = async () => {
      clock.run(1, seconds());
      stop = await record(page, dir, clock);
    };
    await play({ ...directing(page), roll, speed });
    const file = path.join(out, name);
    if (still) {
      const picture = path.join(dir, 'still.png');
      await page.locator('#pointer').evaluate((pointer) => pointer.remove());
      await page.screenshot({ path: picture });
      ffmpeg(['-i', picture, '-vf', sized(screen.out * 1.5), '-quality', '90', `${file}.webp`]);
    } else {
      await stop();
      encode(dir, file, { screen, mp4, quality });
    }
    return `${file}.webp`;
  } finally {
    await context.close();
    await tape.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      out: { type: 'string', default: REELS },
      theme: { type: 'string', default: 'dark' },
      mp4: { type: 'boolean', default: false },
      quality: { type: 'string', default: '60' },
    },
  });
  const names = positionals.length > 0 ? positionals : Object.keys(STORIES);
  const unknown = names.filter((name) => !Object.hasOwn(STORIES, name));
  if (values.help || unknown.length > 0) {
    console.log(unknown.length > 0 ? `No story ${unknown.join(', ')}.\n${HELP}` : HELP);
    process.exitCode = unknown.length > 0 ? 2 : 0;
    return;
  }
  const { theme, mp4 } = values;
  mkdirSync(values.out, { recursive: true });
  const browser = await launchBrowser({ args: process.platform === 'win32' ? DRAWN_BY_GPU : [] });
  try {
    for await (const name of names) {
      const file = await shoot(browser, name, {
        out: values.out,
        theme,
        mp4,
        quality: Number(values.quality),
      });
      console.log(`${path.basename(file)}: ${(statSync(file).size / 1024 / 1024).toFixed(1)} MB`);
    }
  } finally {
    await closeBrowser(browser);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  await main(process.argv.slice(2));
}
