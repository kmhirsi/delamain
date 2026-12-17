import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { reportOf } from '../../../design-spec/report.mjs';
import { guard, readBody, reply } from './webui-http.mjs';
import { onTree, treeOf } from './webui-tree.mjs';

const SPEC = fileURLToPath(new URL('../../../design-spec/spec.mjs', import.meta.url));
const run = promisify(execFile);

export async function designSpecOf(root, { exec = run } = {}) {
  const { stdout } = await exec(process.execPath, [SPEC, root, '--json'], {
    windowsHide: true,
    maxBuffer: 128 * 1024 * 1024,
    timeout: 180_000,
  });
  const spec = JSON.parse(stdout);
  return { spec, report: reportOf(spec) };
}

export function designSpecRoutes({ root, exec }) {
  const kept = new Map();
  const answerOf = (tree, fresh) => {
    const key = `${tree.root}@${tree.sha ?? 'here'}`;
    if (fresh || !kept.has(key)) {
      if (kept.size > 4) {
        kept.delete(kept.keys().next().value);
      }
      const made = designSpecOf(tree.root, { exec }).catch((error) => {
        kept.delete(key);
        throw error;
      });
      kept.set(key, made);
    }
    return kept.get(key);
  };
  const read = onTree(root, async ({ res, tree }) => {
    try {
      reply(res, 200, await answerOf(tree, false));
    } catch (error) {
      reply(res, 500, { error: error.message });
    }
  });
  const post = async (req, res) => {
    try {
      guard(req, `http://127.0.0.1:${req.socket.localPort}`);
      const { branch = null } = (await readBody(req)) ?? {};
      const tree = await treeOf(root, typeof branch === 'string' && branch ? branch : null);
      reply(res, 200, await answerOf(tree, true));
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
  return { read, post };
}
