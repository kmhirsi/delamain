import { existsSync } from 'node:fs';
import path from 'node:path';
import { readMark } from '../../../update-gh-board/private-mark.mjs';
import { isTheirs } from '../../private/files.mjs';

const DOC = 'coding-standards-doc';
const DOC_PROMPT =
  'Write docs/agents/coding-standards.md for this repo: the format, lint, test and type commands it already runs, and the rules its code follows. It is mine: never add it to git, and change no config or hook.';
const LOCAL = 'CLAUDE.local.md';

const theirs = (check) => ({
  ...check,
  fix: undefined,
  rules: undefined,
  optional: true,
  blocking: false,
  detail: `${check.detail} · theirs, not counted: a change is a pull request`,
});

function rules(root, check) {
  if (existsSync(path.join(root, 'CLAUDE.md'))) {
    return theirs(check);
  }
  if (existsSync(path.join(root, LOCAL))) {
    return { ...check, fix: undefined, status: 'pass', detail: `${LOCAL} (yours)` };
  }
  const prompt = `Write ${LOCAL} for this repo: what it is, its layout, the commands to build and test it, and the rules agents must follow. It is mine: never add it to git and never write CLAUDE.md.`;
  return { ...check, detail: `${LOCAL} is missing`, fix: { prompt } };
}

function privately(root, check) {
  if (check.status === 'pass' || check.status === 'skip') {
    return check;
  }
  if (check.id === 'claude-md') {
    return rules(root, check);
  }
  if (check.id === DOC) {
    return { ...check, fix: { prompt: DOC_PROMPT } };
  }
  const theirFile = check.id === 'mcp-config' && isTheirs(root, '.mcp.json');
  return check.group === 'gates' || theirFile ? theirs(check) : check;
}

export function inPrivateMode(root, checks) {
  return readMark(root) ? checks.map((check) => privately(root, check)) : checks;
}

export function privateSetupPrompt(root, prompt) {
  const mark = readMark(root);
  if (!mark || !prompt) {
    return prompt;
  }
  return `This repo is in private mode: ${mark.sharedRepo} is shared with people who do not use Delamain. Write only files git ignores here (CLAUDE.local.md, docs/MAP.md, docs/STORIES.md, GLOSSARY.md, docs/agents/, docs/design/, docs/adr/). Never change or add a file git tracks, never install anything into the repo, and never push. This overrides what follows.\n\n${prompt}`;
}
