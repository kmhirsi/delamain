import { keptThread } from '../server/kept-thread.mjs';

export const builder = keptThread(new URL('webui-codebase-build.mjs', import.meta.url));
