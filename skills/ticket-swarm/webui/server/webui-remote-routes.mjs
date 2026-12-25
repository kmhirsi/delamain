import { finished } from 'node:stream';
import { RefusalError, guard, readBody, reply } from './webui-http.mjs';
import { isRemote } from './webui-trust.mjs';

export const REMOTE_OFF = Object.freeze({
  on: false,
  state: 'off',
  steps: [],
  url: null,
  repos: [],
  login: null,
  machine: null,
  error: null,
  devices: [],
  awake: Object.freeze({ wanted: true, held: false, error: null }),
});

const logged = (error) => console.error(error.message);

export function remoteRoutes({ control }) {
  const stateNow = async () => (control ? control.state() : REMOTE_OFF);
  const read = async ({ res }) => {
    try {
      reply(res, 200, await stateNow());
    } catch (error) {
      reply(res, 500, { error: error.message });
    }
  };
  const keep = async (req, res) => {
    const { awake } = (await readBody(req)) ?? {};
    if (typeof awake !== 'boolean') {
      throw new RefusalError(400, 'Send "awake": true or false.');
    }
    if (!control?.keep) {
      throw new RefusalError(409, 'Remote control is not available in this Web UI.');
    }
    await control.keep(awake);
    reply(res, 200, await stateNow());
  };
  const post = async (req, res) => {
    try {
      guard(req);
      if (new URL(req.url, 'http://127.0.0.1').pathname === '/remote/awake') {
        await keep(req, res);
        return;
      }
      const { on, confirm } = (await readBody(req)) ?? {};
      if (typeof on !== 'boolean') {
        throw new RefusalError(400, 'Send "on": true or false.');
      }
      if (!control?.turn) {
        throw new RefusalError(409, 'Remote control is not available in this Web UI.');
      }
      if (on || !isRemote(req)) {
        await control.turn(on);
        reply(res, 200, await stateNow());
        return;
      }
      if (confirm !== true) {
        throw new RefusalError(409, 'Confirm first: this device loses Delamain. Send "confirm": true.');
      }
      const last = await stateNow();
      finished(res, () => void control.turn(false).catch(logged));
      reply(res, 200, { ...last, on: false, state: 'off', url: null, error: null, devices: [] });
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
  return { read, post };
}
