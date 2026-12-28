import { ActionError, guard, readBody, reply } from '../server/webui-http.mjs';
import { setupEngine } from './setup-engine.mjs';
import { pictureOf } from './setup-picture.mjs';
import { boardsOf, modeOf } from './setup-work.mjs';
import { setupBrief } from './setup-state.mjs';
import { cleanState, cleanUp, commitClean, forgetClean, lookAtMain } from './setup-clean.mjs';

const engines = new Map();

export const briefOf = (root, health) => engines.get(root)?.brief() ?? setupBrief(root, null, health);

const failed = (res, error) =>
  reply(res, error instanceof ActionError ? 400 : (error.status ?? 500), { error: error.message });

const answering =
  (work) =>
  async ({ res }) => {
    try {
      reply(res, 200, await work());
    } catch (error) {
      failed(res, error);
    }
  };

const CLEAN_ACTS = {
  remove: async (root, { way }) => cleanUp(root, way),
  commit: async (root, { message }) => commitClean(root, message),
  look: async (root) => lookAtMain(root),
  forget: async (root) => {
    forgetClean(root);
    return cleanState(root);
  },
};

function cleanPost({ root, engine, saved, changed }) {
  return async (req, res) => {
    try {
      guard(req);
      const body = (await readBody(req)) ?? {};
      if (!Object.hasOwn(CLEAN_ACTS, body.act)) {
        throw new ActionError('There is no such action.');
      }
      if (engine.running()) {
        throw new ActionError('A step of the setup is at work. Wait for it, then clean up.');
      }
      const state = await CLEAN_ACTS[body.act](root, body);
      if (body.act === 'remove') {
        void saved();
      }
      changed();
      reply(res, 200, state);
    } catch (error) {
      failed(res, error);
    }
  };
}

export function setupRoutes({ root, changed, saved, run, health }) {
  const engine = setupEngine({ root, changed, saved, health, ...(run ? { run } : {}) });
  engines.set(root, engine);
  return {
    read: answering(engine.read),
    clean: answering(async () => cleanState(root)),
    cleanPost: cleanPost({ root, engine, saved, changed }),
    boards: answering(async () => boardsOf(root)),
    draft: answering(async () => pictureOf(root, { mode: modeOf(root, 'map') })),
    post: async (req, res) => {
      try {
        guard(req);
        reply(res, 200, await engine.act(await readBody(req)));
      } catch (error) {
        failed(res, error);
      }
    },
  };
}
