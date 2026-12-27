import { parentPort } from 'node:worker_threads';
import { readOne } from './architecture-uses.mjs';
import { loadParser } from './parser.mjs';

const loading = loadParser();

parentPort.on('message', async (files) => {
  const parser = await loading;
  parentPort.postMessage(
    files.map((file) => readOne(parser, file)),
    [],
  );
});
