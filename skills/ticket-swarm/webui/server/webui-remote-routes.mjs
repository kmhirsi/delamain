import { finished } from 'node:stream';
import { RefusalError, guard, readBody, reply } from './webui-http.mjs';
import { isRemote } from './webui-trust.mjs';

export const REMOTE_OFF = Object.freeze({
  on: false,
  state: 'off',
  steps: [],
  url: null,
  login: null,
  machine: null,
  error: null,
  devices: [],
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
  const post = async (req, res) => {
    try {
      guard(req);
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
