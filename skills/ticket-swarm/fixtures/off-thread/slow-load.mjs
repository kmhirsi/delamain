import { setTimeout as sleep } from 'node:timers/promises';

export const LOAD_MS = 400;
await sleep(LOAD_MS);

export const hello = () => 'hello';
