// The entry of an `offThread` worker (`off-thread.mjs`): call one exported function of a module.
import { workerData } from 'node:worker_threads';

const { moduleUrl, name, args } = workerData;
const module = await import(moduleUrl);
if (typeof module[name] !== 'function') {
  throw new Error(`${moduleUrl} exports no function ${name}`);
}
await module[name](...args);
