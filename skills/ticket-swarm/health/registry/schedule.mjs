import '../../../update-gh-board/path-only.mjs';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { changedMs, triesFile } from '../../runner/interface-files.mjs';
import { runChecks } from '../index.mjs';
import { renewed, summarize } from '../registry.mjs';
import { modelCheck } from '../runtime/model-check.mjs';
import { planUsage, providerSet } from '../runtime/runtime.mjs';
import { recordQuality } from '../quality/quality-history.mjs';
import { checkoutOf } from '../architecture/checkout.mjs';
import { execAll, result } from './shared.mjs';

const FAST_MS = 5 * 60e3;
const TICK_MS = 10e3;

export const ASK_SERVER = '--ask-server';
export const ASKED = 'architecture';

function serverReader() {
  let asked = null;
  const read = () => {
    asked = Promise.withResolvers();
    process.stdout.write(`${ASKED}\n`);
    return asked.promise;
  };
  const answer = (text) => {
    const { error, ...built } = JSON.parse(text);
    if (error) {
      asked?.reject(new Error(error));
    } else {
      asked?.resolve(built);
    }
  };
  return { read, answer };
}

function qualityDraw(root, { exec, now, built }) {
  let drawn = null;
  let drawing = false;
  const draw = async () => {
    const checkout = await checkoutOf(root, undefined, exec);
    if (!checkout || checkout.stamp === drawn) {
      return;
    }
    drawn = checkout.stamp;
    const given = await built?.().catch((error) => {
      process.stderr.write(`Health reads the architecture itself, for the server could not: ${error.message}\n`);
    });
    drawn = given?.checkout.stamp ?? drawn;
    await recordQuality({ root, exec, now, checkout, ...given });
  };
  const redraw = () => {
    if (drawing) {
      return;
    }
    drawing = true;
    draw()
      .catch((error) => {
        process.stderr.write(`quality record of the checkout: ${error.message}\n`);
      })
      .finally(() => {
        drawing = false;
      });
  };
  return redraw;
}

function usageOf(root, exec) {
  return providerSet(root).map((provider) => {
    try {
      return Object.assign({ provider }, planUsage(root, { exec, provider }));
    } catch (error) {
      return Object.assign({ provider }, result('skip', String(error.stderr || error.message || error).trim()));
    }
  });
}

export function scheduleChecks({ root, exec = execAll, now = Date.now, built = null }) {
  const redraw = qualityDraw(root, { exec, now, built });
  const models = modelCheck(root);
  let fast = [];
  let warnings = [];
  let harnesses = [];
  let usage = [];
  let fastAt = null;
  let triedAt = null;
  const tick = (again = false) => {
    const at = now();
    const tried = changedMs(triesFile(root));
    if (again || fastAt === null || tried !== triedAt || at - fastAt >= FAST_MS) {
      fastAt = at;
      triedAt = tried;
      ({ checks: fast, warnings, harnesses } = runChecks({ root, exec, now }));
      usage = usageOf(root, exec);
    }
    redraw();
    models.tick();
  };
  const again = (only) => {
    fast = renewed(fast, runChecks({ root, exec, now, only }).checks);
  };
  const run = (provider, check) => {
    if (check === 'model-check') {
      void models.run(provider);
    }
  };
  const all = () => (fast.length > 0 ? [...fast, ...models.checks()] : []);
  const outcome = () => ({ ...summarize(all()), warnings, harnesses, usage });
  return { tick, again, run, result: outcome };
}

export function serveChecks({ root, exec = execAll, asks = false }) {
  const server = serverReader();
  const built = asks ? server.read : null;
  const checks = scheduleChecks({ root, exec, built });
  let sent = '';
  let answers = 0;
  const send = (again) => {
    answers += again ? 1 : 0;
    const text = JSON.stringify({ ...checks.result(), answers });
    if (again || text !== sent) {
      sent = text;
      process.stdout.write(`${text}\n`);
    }
  };
  const step = (again) => {
    checks.tick(again);
    send(again);
  };
  step(false);
  setInterval(() => step(false), TICK_MS);
  createInterface({ input: process.stdin })
    .on('line', (line) => {
      if (line.startsWith(`${ASKED} `)) {
        server.answer(line.slice(ASKED.length + 1));
        return;
      }
      if (line.startsWith('only ')) {
        checks.again(line.slice(5).split(','));
        send(true);
        return;
      }
      if (line.startsWith('run ')) {
        const [provider, check] = line.slice(4).split(' ');
        checks.run(provider, check);
      }
      step(true);
    })
    .on('close', () => process.exit(0));
}

function isMain() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return realpathSync(import.meta.filename) === realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isMain()) {
  const [, , root = '.', ...flags] = process.argv;
  serveChecks({ root: path.resolve(root), asks: flags.includes(ASK_SERVER) });
}
