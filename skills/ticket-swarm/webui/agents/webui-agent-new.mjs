// A new agent definition from the New agent form: `POST /agents/new` writes `.claude/agents/<name>.md` from a
// template of `agent-templates/`. It never overwrites a file and does not commit.
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { guard, readBody, reply } from '../server/webui-http.mjs';
import { TIERS, tierKey } from '../../runner/interface-ladder.mjs';
import { claudeProvider } from '../../providers/index.mjs';

export const NAME = /^swarm-[a-z][a-z0-9-]*$/u;
const KINDS = new Set(['worker', 'reviewer']);

const refusal = (status, field, error) => ({ error, field, status });

const text = (value) => (typeof value === 'string' ? value.trim() : '');

/** The refusal of the first bad field; null when all are good. */
function badField({ name, kind, description, model, prompt }) {
  if (typeof name !== 'string' || !NAME.test(name)) {
    return refusal(400, 'name', 'The name is "swarm-", a letter, then small letters, digits or "-".');
  }
  if (!KINDS.has(kind)) {
    return refusal(400, 'kind', 'The kind is worker or reviewer.');
  }
  if (!text(description)) {
    return refusal(400, 'description', 'Give a description.');
  }
  if (!tierKey(text(model))) {
    return refusal(400, 'model', `The model is one of ${TIERS.join(', ')}.`);
  }
  if (prompt !== undefined && typeof prompt !== 'string') {
    return refusal(400, 'prompt', 'The prompt is a text.');
  }
  return null;
}

/** Whether `.claude` or `.claude/agents` of `root` is a link that leaves the repo, or one with no target. */
export function leavesRepo(root) {
  const repo = realpathSync(root);
  return ['.claude', path.join('.claude', 'agents')].some((dir) => {
    const full = path.join(root, dir);
    if (!lstatSync(full, { throwIfNoEntry: false })) {
      return false;
    }
    try {
      const to = path.relative(repo, realpathSync(full));
      return to === '..' || to.startsWith(`..${path.sep}`) || path.isAbsolute(to);
    } catch {
      return true;
    }
  });
}

/** The template of `kind` with the `values` in its `{{key}}` places. A value is not read again. */
function fill(kind, values) {
  const template = readFileSync(path.join(import.meta.dirname, 'agent-templates', `${kind}.md`), 'utf8');
  return (
    template
      .replaceAll('\r\n', '\n')
      .replaceAll(/\{\{(?<key>\w+)\}\}/gu, (_, key) => values[key])
      // With no prompt, its place leaves no second empty line.
      .replace(/\n{3,}/u, '\n\n')
      // A plain YAML value cannot hold ": " or " #".
      .replace(/^description: (?<value>.*(?:: | #).*)$/mu, (_, value) => `description: ${JSON.stringify(value)}`)
  );
}

/**
 * Writes the definition of a new agent. `file` is relative to `root`.
 * @param {{ root: string, name: string, kind: 'worker' | 'reviewer', description: string, model: string,
 *   prompt?: string }} options
 * @returns {{ file: string } | { error: string, field: string, status: number }}
 */
export function newAgent({ root, name, kind, description, model, prompt }) {
  const bad = badField({ name, kind, description, model, prompt });
  if (bad) {
    return bad;
  }
  if (leavesRepo(root)) {
    return refusal(403, 'name', '.claude/agents is a link outside the repo.');
  }
  const file = `.claude/agents/${name}.md`;
  // One line, as the frontmatter needs, with a full stop before the next sentence.
  const line = text(description).replaceAll(/\s+/gu, ' ');
  const content = fill(kind, {
    name,
    description: /[.!?]$/u.test(line) ? line : `${line}.`,
    // Claude Code reads the frontmatter: it names the Claude model of the tier.
    model: claudeProvider.mapModel(tierKey(text(model))),
    prompt: text(prompt).replaceAll('\r\n', '\n'),
  });
  mkdirSync(path.join(root, '.claude', 'agents'), { recursive: true });
  try {
    writeFileSync(path.join(root, file), content, { flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') {
      return refusal(409, 'name', `${file} exists already.`);
    }
    throw error;
  }
  return { file };
}

/** The handler of `POST /agents/new`; `changed` runs after a write, so the page gets the new roster. */
export function agentNewRoute({ root, changed }) {
  return async (req, res) => {
    try {
      guard(req, `http://127.0.0.1:${req.socket.localPort}`);
      const body = (await readBody(req)) ?? {};
      const { name, kind, description, model, prompt } = body;
      const done = newAgent({ root, name, kind, description, model, prompt });
      if (done.error) {
        reply(res, done.status, { error: done.error, field: done.field });
        return;
      }
      changed?.();
      reply(res, 200, done);
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}
