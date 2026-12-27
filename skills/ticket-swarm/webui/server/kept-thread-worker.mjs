import { parentPort, workerData } from 'node:worker_threads';

const loading = import(workerData.moduleUrl);

parentPort.on('message', async ({ id, name, args }) => {
  try {
    const module = await loading;
    if (typeof module[name] !== 'function') {
      throw new Error(`${workerData.moduleUrl} exports no function ${name}`);
    }
    parentPort.postMessage({ id, value: await module[name](...args) }, []);
  } catch (error) {
    parentPort.postMessage({ id, error }, []);
  }
});
