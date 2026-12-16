// The save of an agent definition from the agent inspector: `POST /agent-file` checks the text and writes the
// definition file. It only changes a file that exists (`POST /agents/new` makes one) and does not commit.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { leavesRepo, NAME } from './webui-agent-new.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';
import { frontmatter } from '../model/webui-roster.mjs';
import { writeAtomic, textDiff } from '../../runner/interface-files.mjs';
import { TIERS } from '../../runner/interface-ladder.mjs';
import { claudeProvider } from '../../providers/index.mjs';

/** The most characters of a definition file: what `GET /agent-file` gives the page. */
export const TEXT_MAX = 100_000;

/** The folders of the definitions; one in the first replaces the one of the same name in the second. */
const DIRS = ['.claude/agents', 'agents'];

const refusal = (status, error) => ({ error, status });

/** The models a frontmatter may name: Claude Code reads it, so they are the Claude names of the tiers. */
const CLAUDE_MODELS = TIERS.map((t) => claudeProvider.mapModel(t));

/** The errors of the frontmatter block `head` of the definition `name`. */
function headErrors(name, head) {
  const lines = head.split('\n');
  // A line is a key with its value, or goes on with the value above it (a list item, an indented line).
  const stray = lines.find((line) => line.trim() && !/^(?:\w[\w-]*:(?:\s|$)|\s|-\s)/u.test(line));
  const meta = frontmatter(`---\n${head}\n---`);
  const plain = /^description:\s*(?<value>[^"'|>\s].*)$/mu.exec(head)?.groups.value ?? '';
  return [
    stray !== undefined && `The frontmatter line "${stray.trim().slice(0, 60)}" is not "key: value".`,
    meta.name !== name && `The name in the frontmatter must be "${name}".`,
    !String(meta.description ?? '').trim() && 'The frontmatter needs a description.',
    /: | #/u.test(plain) && 'A description with ": " or " #" must be in double quotes.',
    !CLAUDE_MODELS.includes(String(meta.model ?? '').toLowerCase()) &&
      `The model in the frontmatter is one of ${CLAUDE_MODELS.join(', ')}.`,
  ].filter(Boolean);
}

/**
 * What is wrong with `text` as the definition file of the agent `name`: the name, the frontmatter (it parses,
 * and has the same name, a description and a model) and the prompt below it. An empty list: it is valid.
 * @param {unknown} name
 * @param {unknown} text
 * @returns {string[]}
 */
export function definitionErrors(name, text) {
  if (typeof name !== 'string' || !NAME.test(name)) {
    return ['The name is "swarm-", a letter, then small letters, digits or "-".'];
  }
  if (typeof text !== 'string' || !text.trim()) {
    return ['The definition file is empty.'];
  }
  if (text.length > TEXT_MAX) {
    return [`The definition file is longer than ${TEXT_MAX} characters.`];
  }
  const parts = /^---\n(?<head>[\s\S]*?)\n---(?:\n(?<body>[\s\S]*))?$/u.exec(text.replaceAll('\r\n', '\n'));
  if (!parts) {
    return ['The file must start with a frontmatter block between two "---" lines.'];
  }
  const { head, body = '' } = parts.groups;
  return [...headErrors(name, head), ...(body.trim() ? [] : ['The file needs a prompt below the frontmatter.'])];
}

/** Whether the path `full` is inside the repo `root`, after its links. */
function inRepo(root, full) {
  const to = path.relative(realpathSync(root), full);
  return to !== '' && to !== '..' && !to.startsWith(`..${path.sep}`) && !path.isAbsolute(to);
}

/**
 * The definition file of `name` as `{ file, full }`: `file` is relative to `root`, `full` is what a write
 * changes (the target of a link). A refusal when no file has the name, or when the file is outside the repo.
 */
export function definitionFile(root, name) {
  const file = DIRS.map((dir) => `${dir}/${name}.md`).find((f) => existsSync(path.join(root, f)));
  if (!file) {
    return refusal(404, `No agent definition has the name ${name}.`);
  }
  if (leavesRepo(root)) {
    return refusal(403, '.claude/agents is a link outside the repo.');
  }
  // A definition can be a link to a file of the repo: the write goes to that file, and the link stays.
  const full = realpathSync(path.join(root, file));
  return inRepo(root, full) ? { file, full } : refusal(403, `${file} is a link outside the repo.`);
}

/**
 * `{ errors, diff }` of a save of `text` as the definition of the agent `name`. It writes with no error and no
 * dry run. A refusal (`{ error, status }`) when the agent has no definition file in the repo.
 * @param {{ root: string, name: string, text: string, dryRun: boolean }} options
 * @returns {{ errors: string[], diff: string } | { error: string, status: number }}
 */
export function saveAgentFile({ root, name, text, dryRun }) {
  if (typeof name !== 'string' || !NAME.test(name)) {
    return refusal(400, 'The name is "swarm-", a letter, then small letters, digits or "-".');
  }
  const found = definitionFile(root, name);
  if (found.error) {
    return found;
  }
  const before = readFileSync(found.full, 'utf8');
  const after = text.replaceAll('\r\n', '\n');
  const errors = definitionErrors(name, after);
  if (before.length > TEXT_MAX) {
    // The page got only the start of it.
    errors.push(`${found.file} is longer than ${TEXT_MAX} characters. Edit it in an editor.`);
  }
  const diff = textDiff(found.file, before.replaceAll('\r\n', '\n'), after);
  if (errors.length === 0 && !dryRun && diff) {
    // A file with Windows line ends keeps them.
    writeAtomic(found.full, before.includes('\r\n') ? after.replaceAll('\n', '\r\n') : after);
  }
  return { errors, diff };
}

/** The handler of `POST /agent-file`; `changed` runs after a write, so the page gets the new roster. */
export function agentFileRoute({ root, changed }) {
  return async (req, res) => {
    try {
      guard(req, `http://127.0.0.1:${req.socket.localPort}`);
      const { name, text, dryRun } = (await readBody(req)) ?? {};
      if (typeof name !== 'string' || typeof text !== 'string' || typeof dryRun !== 'boolean') {
        reply(res, 400, { error: 'Send a name, a text and a dryRun flag.' });
        return;
      }
      const done = saveAgentFile({ root, name, text, dryRun });
      if (done.error) {
        reply(res, done.status, { error: done.error });
        return;
      }
      if (done.errors.length === 0 && !dryRun) {
        changed?.();
      }
      reply(res, 200, done);
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}
