import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  readJson,
  isObject,
  pipelineText,
  textDiff,
  completed,
  listUnits,
  loadPipeline,
  PIPELINE_FILE,
  validatePipeline,
} from '../../runner/interface-files.mjs';
import { guard, ownHost, readBody, reply } from '../server/webui-http.mjs';

const pipelinePath = (root) => path.join(root, ...PIPELINE_FILE.split('/'));

const swarmBlock = (root) => readJson(path.join(root, 'docs', 'agents', 'board.json'))?.swarm ?? {};

const textOf = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');

function agentNames(root) {
  const dir = path.join(root, '.claude', 'agents');
  const names = existsSync(dir) ? readdirSync(dir) : [];
  return names.filter((name) => name.endsWith('.md')).map((name) => name.slice(0, -'.md'.length));
}

function read(root) {
  const used = loadPipeline(root);
  const file = existsSync(pipelinePath(root));
  const pipeline = file ? JSON.parse(readFileSync(pipelinePath(root), 'utf8')) : used;
  return { pipeline, file, errors: validatePipeline(used, root), agents: agentNames(root) };
}

function write(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}

function save({ root, saved }, { pipeline, dryRun }) {
  const errors = validatePipeline(completed(pipeline, swarmBlock(root)), root);
  const file = pipelinePath(root);
  const before = textOf(file);
  const after = pipelineText(pipeline);
  const diff = textDiff(PIPELINE_FILE, before, after);
  if (errors.length === 0 && !dryRun) {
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
