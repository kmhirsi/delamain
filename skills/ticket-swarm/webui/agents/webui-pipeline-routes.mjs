// The pipeline routes of the Web UI: `GET /pipeline` reads the file for the editor, `POST /pipeline` checks and
// writes it. It does not commit the file. `GET /pipeline/units` lists the units. Design: `docs/PIPELINE.md` 3.4.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readJson } from '../../runner/files.mjs';
import { isObject } from '../../runner/pipeline/pipeline-schema.mjs';
import { pipelineText, textDiff } from '../../runner/pipeline/pipeline-text.mjs';
import {
  completed,
  listUnits,
  loadPipeline,
  PIPELINE_FILE,
  validatePipeline,
} from '../../runner/pipeline/pipeline.mjs';
import { guard, ownHost, readBody, reply } from '../server/webui-http.mjs';

const pipelinePath = (root) => path.join(root, ...PIPELINE_FILE.split('/'));

/** The `swarm` block of the `board.json` of `root`. */
const swarmBlock = (root) => readJson(path.join(root, 'docs', 'agents', 'board.json'))?.swarm ?? {};

const textOf = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');

/** The names of the agent definitions of `root`. */
function agentNames(root) {
  const dir = path.join(root, '.claude', 'agents');
  const names = existsSync(dir) ? readdirSync(dir) : [];
  return names.filter((name) => name.endsWith('.md')).map((name) => name.slice(0, -'.md'.length));
}

/** What the editor starts from: the file as it is, else the default pipeline; and what is wrong with it. */
function read(root) {
  const used = loadPipeline(root);
  const file = existsSync(pipelinePath(root));
  // With no file, the pipeline in use is the default one.
  const pipeline = file ? JSON.parse(readFileSync(pipelinePath(root), 'utf8')) : used;
  return { pipeline, file, errors: validatePipeline(used, root), agents: agentNames(root) };
}

/** Writes through a second file, so a reader never sees a part of the text. */
function write(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}

/** `{ errors, diff }` of a save of `pipeline`. It writes with no error and no dry run. */
function save({ root, saved }, { pipeline, dryRun }) {
  // Checked as the runner reads it: with the values it takes from the board config.
  const errors = validatePipeline(completed(pipeline, swarmBlock(root)), root);
  const file = pipelinePath(root);
  const before = textOf(file);
  const after = pipelineText(pipeline);
  const diff = textDiff(PIPELINE_FILE, before, after);
  if (errors.length === 0 && !dryRun) {
    // A file with Windows line ends keeps them.
    write(file, before.includes('\r\n') ? after.replaceAll('\n', '\r\n') : after);
    void saved();
  }
  return { errors, diff };
}

async function post(context, req, res) {
  try {
    guard(req, `http://127.0.0.1:${req.socket.localPort}`);
    const body = await readBody(req);
    if (!isObject(body?.pipeline) || typeof body.dryRun !== 'boolean') {
      reply(res, 400, { error: 'Send a pipeline object and a dryRun flag.' });
      return;
    }
    reply(res, 200, save(context, body));
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

function get({ root }, req, res, answer) {
  if (!ownHost(req)) {
    reply(res, 403, { error: 'Only the Web UI address can read the pipeline.' });
    return;
  }
  try {
    reply(res, 200, answer(root));
  } catch (error) {
    reply(res, 500, { error: error.message });
  }
}

/**
 * The pipeline routes. The handler returns true when it took the request; `saved` runs after each write.
 * @param {{ root: string, saved: () => Promise<void> }} context
 */
export function pipelineRoutes(context) {
  return (req, res, url) => {
    if (url.pathname === '/pipeline/units' && req.method === 'GET') {
      get(context, req, res, listUnits);
      return true;
    }
    if (url.pathname !== '/pipeline' || (req.method !== 'GET' && req.method !== 'POST')) {
      return false;
    }
    if (req.method === 'GET') {
      get(context, req, res, read);
    } else {
      void post(context, req, res);
    }
    return true;
  };
}
