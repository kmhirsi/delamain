import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { leavesRepo, NAME } from './webui-agent-new.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';
import { bundledAgents } from '../../agent-streams/agent-files/agent-files.mjs';
import { frontmatter } from '../model/webui-roster.mjs';
import { writeAtomic, textDiff } from '../../runner/interface-files.mjs';
import { TIERS } from '../../runner/interface-ladder.mjs';
import { claudeProvider } from '../../providers/index.mjs';

export const TEXT_MAX = 100_000;

const DIRS = ['.claude/agents', 'agents'];

const refusal = (status, error) => ({ error, status });

const CLAUDE_MODELS = TIERS.map((t) => claudeProvider.mapModel(t));

function headErrors(name, head) {
  const lines = head.split('\n');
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

function inRepo(root, full) {
  const to = path.relative(realpathSync(root), full);
  return to !== '' && to !== '..' && !to.startsWith(`..${path.sep}`) && !path.isAbsolute(to);
}

export function definitionFile(root, name) {
  const file = DIRS.map((dir) => `${dir}/${name}.md`).find((f) => existsSync(path.join(root, f)));
  const bundled = file ? null : bundledAgents().find((one) => one.name === name);
  if (!file && !bundled) {
    return refusal(404, `No agent definition has the name ${name}.`);
  }
  if (leavesRepo(root)) {
    return refusal(403, '.claude/agents is a link outside the repo.');
  }
  if (bundled) {
    const own = `${DIRS[0]}/${name}.md`;
    return { file: own, full: bundled.full, writeTo: path.join(root, own) };
  }
  const full = realpathSync(path.join(root, file));
  return inRepo(root, full) ? { file, full, writeTo: full } : refusal(403, `${file} is a link outside the repo.`);
}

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
    errors.push(`${found.file} is longer than ${TEXT_MAX} characters. Edit it in an editor.`);
  }
  const diff = textDiff(found.file, before.replaceAll('\r\n', '\n'), after);
  if (errors.length === 0 && !dryRun && diff) {
    mkdirSync(path.dirname(found.writeTo), { recursive: true });
    writeAtomic(found.writeTo, before.includes('\r\n') ? after.replaceAll('\n', '\r\n') : after);
  }
  return { errors, diff, file: found.file };
}

export function agentFileRoute({ root, changed }) {
  return async (req, res) => {
    try {
      guard(req);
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
