import { ActionError, guard, readBody, reply } from '../server/webui-http.mjs';
import { setupEngine } from './setup-engine.mjs';
import { pictureOf } from './setup-picture.mjs';
import { boardsOf, modeOf } from './setup-work.mjs';
import { setupBrief } from './setup-state.mjs';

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

export function setupRoutes({ root, changed, saved, run, health }) {
  const engine = setupEngine({ root, changed, saved, health, ...(run ? { run } : {}) });
  engines.set(root, engine);
  return {
    read: answering(engine.read),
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
