#!/usr/bin/env node
import path from 'node:path';
import { parseArgs } from 'node:util';
import { openBrowser } from '../../webui/server/webui-open.mjs';
import { startTape } from './play.mjs';

const RUN = path.join(import.meta.dirname, 'samples', 'remote-run.tape');

const HELP = `demo.mjs: a recorded run of Delamain in the browser, from the questions to the merge
  No agent starts, nothing leaves this machine, and no login is needed.
  --port <n>   port to listen on (default: a free one)
  --no-open    do not open the browser`;

const { values } = parseArgs({
  options: {
    help: { type: 'boolean', short: 'h' },
    port: { type: 'string', default: '0' },
    'no-open': { type: 'boolean' },
  },
});
if (values.help) {
  console.log(HELP);
} else {
  const tape = await startTape(RUN, { port: Number(values.port), demo: true });
  console.log(`Demo: ${tape.url}\nA recorded run. Press Play, or press a chapter. Ctrl+C ends it.`);
  if (!values['no-open']) {
    openBrowser(tape.url);
  }
}
