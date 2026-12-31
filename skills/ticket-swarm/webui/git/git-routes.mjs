import { setTimeout as sleep } from 'node:timers/promises';
import { keptThread } from '../server/kept-thread.mjs';
import { RefusalError, guard, readBody, reply } from '../server/webui-http.mjs';

const ENGINE = new URL('git-engine.mjs', import.meta.url);
const SIZES = new URL('git-size.mjs', import.meta.url);
const CLOSE_MS = 10e3;
const BODY_MAX = 512 * 1024;

const targetIn = (url, key) => ({ kind: url.searchParams.get(`${key}Kind`), name: url.searchParams.get(key) });

const send = (res, done) => {
  const { ok, ...rest } = done;
  reply(res, ok ? 200 : 409, rest);
};

const read =
  (work) =>
  async ({ res, url }) => {
    try {
      send(res, await work(url));
    } catch (error) {
      reply(res, 500, { error: error.message });
    }
  };
const post =
  (work, after = () => {}) =>
  async (req, res) => {
    try {
      guard(req);
      const body = await readBody(req, BODY_MAX);
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        throw new RefusalError(400, 'Send an object.');
      }
      const done = await work(body);
      after(done);
      send(res, done);
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };

export function gitRoutes({ root, home, changed = () => {} }) {
  const where = { root, home };
  const reader = keptThread(ENGINE);
  const worker = keptThread(ENGINE);
  const sizes = keptThread(SIZES);
  const acting = new Set();
  const actOn = async (body) => {
    const done = worker.call('actOf', where, body);
    acting.add(done);
    try {
      return await done;
    } finally {
      acting.delete(done);
    }
  };
  const told = (done) => {
    if (done.ok) {
      try {
        changed();
      } catch {}
    }
  };
  return {
    reads: {
      '/git': read(async (url) => reader.call('viewOf', where, url.searchParams.get('place'))),
      '/git/trees': read(async () => reader.call('treesView', where)),
      '/git/one': read(async (url) =>
        reader.call('oneOf', where, {
          place: url.searchParams.get('place'),
          what: url.searchParams.get('what'),
          id: url.searchParams.get('id'),
          a: targetIn(url, 'a'),
          b: targetIn(url, 'b'),
        }),
      ),
      '/git/disk': read(async (url) => {
        const places = await reader.call('placesFor', where);
        const disk = await sizes.call('diskOf', { ...places, again: url.searchParams.get('again') === '1' });
        return { ok: true, ...disk };
      }),
    },
    posts: {
      '/git/act': post(actOn, told),
      '/git/look': post(async (body) => reader.call('lookOf', where, body)),
    },
    close: async () => {
      await Promise.race([Promise.allSettled(acting), sleep(CLOSE_MS, null, { ref: false })]);
      await Promise.all([reader.close(), worker.close(), sizes.close()]);
    },
  };
}
