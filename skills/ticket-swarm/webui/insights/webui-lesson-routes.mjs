// The lesson routes of the Web UI (SPEC 5.7): `GET /lessons`, `POST /retro` and `POST /lesson`.
import { spawn as nodeSpawn } from 'node:child_process';
import { homedir } from 'node:os';
import { guard, readBody, reply } from '../server/webui-http.mjs';
import { insightsOf } from './webui-insights.mjs';
import { applyLesson, previewChange } from './webui-lesson-apply.mjs';
import { LessonError, setStatus, verify } from './webui-lessons.mjs';
import { lastRetro, RetroError, runRetro } from './webui-retro.mjs';

async function post(req, res, run) {
  try {
    guard(req, `http://127.0.0.1:${req.socket.localPort}`);
    const [status, value] = await run(await readBody(req));
    reply(res, status, value);
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

/** `POST /lesson { id, status, preview? }`: Apply (`applied`) writes the change; `preview` only shows it. */
function lessonPost({ root, home }, body) {
  const { id, status, preview } = body ?? {};
  if (typeof id !== 'string' || !id) {
    throw new LessonError(400, 'Name the lesson.');
  }
  if (status === 'applied') {
    return preview === true
      ? [200, { preview: previewChange({ root, home, id }) }]
      : [200, applyLesson({ root, home, id })];
  }
  if (status === 'dismissed') {
    return [200, { lesson: setStatus({ root, home, id, status }) }];
  }
  throw new LessonError(400, 'A lesson can be applied or dismissed.');
}

/**
 * The lesson routes. The handler returns true when it took the request.
 * @param {{ root: string, home?: string, spawn?: Function }} options
 */
export function lessonRoutes({ root, home = homedir(), spawn = nodeSpawn }) {
  let running = false;
  const retro = async (body) => {
    if (running) {
      throw new RetroError(409, 'A retro runs already.');
    }
    running = true;
    try {
      return [200, await runRetro({ root, home, range: body?.range ?? '7d', spawn })];
    } finally {
      running = false;
    }
  };
  const posts = {
    '/retro': retro,
    '/lesson': (body) => lessonPost({ root, home }, body),
  };
  return (req, res, url) => {
    if (req.method === 'POST' && Object.hasOwn(posts, url.pathname)) {
      void post(req, res, posts[url.pathname]);
      return true;
    }
    if (req.method === 'GET' && url.pathname === '/lessons') {
      try {
        const lessons = verify({ root, home, insights: insightsOf(root, '7d') });
        reply(res, 200, { lessons, retro: lastRetro(root), running });
      } catch (error) {
        reply(res, 500, { error: error.message });
      }
      return true;
    }
    return false;
  };
}
