import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { reportOf } from '../../../design-spec/report.mjs';
import { writeSpec } from '../../../design-spec/spec.mjs';
import { specRuns } from './webui-design-spec-run.mjs';
import { guard, readBody, reply } from './webui-http.mjs';
import { onTree, treeOf } from './webui-tree.mjs';

const SPEC = fileURLToPath(new URL('../../../design-spec/spec.mjs', import.meta.url));
function run(command, args, { onLine = null, timeout, windowsHide }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide });
    const out = [];
    let said = '';
    let pending = '';
    const timer = setTimeout(() => child.kill(), timeout);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      const lines = (pending + chunk).split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (line.startsWith('{')) {
          onLine?.(line);
        } else {
          said += `${line}\n`;
        }
      }
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout: out.join('') });
      } else {
        reject(new Error(said.trim() || `spec.mjs stopped with code ${code}`));
      }
    });
  });
}

const lineOf = (told) => (line) => {
  try {
    told(JSON.parse(line));
  } catch {}
};

export const SAVED_DIR = 'docs/design';
export const SAVED_REPORT = `${SAVED_DIR}/DESIGN-REPORT.md`;

export async function designSpecOf(root, { exec = run, told = null } = {}) {
  const { stdout } = await exec(process.execPath, [SPEC, root, '--json', '--progress'], {
    windowsHide: true,
    maxBuffer: 128 * 1024 * 1024,
    timeout: 180_000,
    onLine: told && lineOf(told),
  });
  const spec = JSON.parse(stdout);
  return { spec, report: reportOf(spec) };
}

const bodyOf = (text) => text.replaceAll('\r\n', '\n').replace(/^Generated .*$/mu, '');

function readOr(file, parse) {
  try {
    return parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function savedOf(dir, report) {
  const json = path.join(dir, SAVED_DIR, 'design-spec.json');
  const md = path.join(dir, SAVED_REPORT);
  if (!existsSync(json) && !existsSync(md)) {
    return null;
  }
  const kept = readOr(json, JSON.parse);
  const text = readOr(md, (t) => t);
  return {
    path: SAVED_REPORT,
    generatedAt: kept?.generatedAt ?? null,
    commit: kept?.commit ?? null,
    current: text !== null && kept !== null && bodyOf(text) === bodyOf(report),
  };
}

const refused = (status, message) => Object.assign(new Error(message), { status });

export function designSpecRoutes({ root, exec }) {
  const kept = new Map();
  const runs = specRuns(root);
  const answerOf = (tree, fresh) => {
    const key = `${tree.root}@${tree.sha ?? 'here'}`;
    if (fresh || !kept.has(key)) {
      if (kept.size > 4) {
        kept.delete(kept.keys().next().value);
      }
      const one = runs.start(tree.branch ?? null);
      const made = designSpecOf(tree.root, { exec, told: one.told }).then(
        (answer) => {
          one.end();
          return answer;
        },
        (error) => {
          one.end(error);
          kept.delete(key);
          throw error;
        },
      );
      kept.set(key, made);
    }
    return kept.get(key);
  };
  const withSaved = async (tree, fresh) => {
    const answer = await answerOf(tree, fresh);
    return { ...answer, saved: savedOf(tree.root, answer.report), checkedOut: tree.checkedOut };
  };
  const posted = async (req) => {
    guard(req, `http://127.0.0.1:${req.socket.localPort}`);
    const { branch = null } = (await readBody(req)) ?? {};
    return treeOf(root, typeof branch === 'string' && branch ? branch : null);
  };
  const read = onTree(root, async ({ res, tree }) => {
    try {
      reply(res, 200, await withSaved(tree, false));
    } catch (error) {
      reply(res, 500, { error: error.message });
    }
  });
  const post = async (req, res) => {
    try {
      reply(res, 200, await withSaved(await posted(req), true));
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
  const write = async (req, res) => {
    try {
      const tree = await posted(req);
      if (!tree.checkedOut) {
        throw refused(409, `Check out ${tree.branch} to write its design spec: only the checkout is written.`);
      }
      const { spec } = await answerOf(tree, true);
      writeSpec(spec, path.join(tree.root, SAVED_DIR));
      reply(res, 200, await withSaved(tree, false));
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
  const status = ({ res }) => reply(res, 200, runs.status());
  return { read, post, write, status };
}
