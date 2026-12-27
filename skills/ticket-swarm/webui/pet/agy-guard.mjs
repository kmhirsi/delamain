import { appendFileSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { THREAT_DOC } from '../../health/architecture/threat-model.mjs';

export const GUARD_ENV = 'DELAMAIN_CHAT_GUARD';
export const POLICY_FILE = 'policy.json';
export const EVENTS_FILE = 'events.ndjson';

export const EDIT_TOOLS = new Set([
  'write_file',
  'edit_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
]);
export const SHELL_TOOLS = new Set(['run_command', 'send_command_input']);
const PATHS = ['Path', 'AbsolutePath', 'TargetFile', 'FilePath', 'File'];

const KEPT =
  /(?:^|\/)\.(?:git|claude|agents|husky|vscode|idea)(?:\/|$)|^(?:docs\/agents\/board\.json|lefthook\.ya?ml|\.mcp\.json|\.gitmodules)$/iu;

const PLAN = 'The owner chose Plan only: change nothing and run nothing. Say what you would do instead.';
const RULES = 'The rules of this repo keep this for the owner. Do not try it another way; say what you wanted to do.';
export const CONFIRMED =
  'The owner confirms the threat model, so nobody edits its file by hand: offer the change with the tool "propose".';
const OWN = 'These files belong to the chat itself, so the agent may not change them.';

export const pathOf = (args) => PATHS.map((key) => args?.[key]).find((v) => typeof v === 'string' && v) ?? '';

export function isInside(folder, file) {
  if (!folder || !file) {
    return false;
  }
  const rel = path.relative(folder, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function realOf(file) {
  const rest = [];
  let at = file;
  while (true) {
    try {
      return path.join(realpathSync.native(at), ...rest);
    } catch {
      const up = path.dirname(at);
      if (up === at) {
        return file;
      }
      rest.unshift(path.basename(at));
      at = up;
    }
  }
}

export function isFree(root, file) {
  const top = realOf(root);
  const real = realOf(path.resolve(root, file));
  return (
    isInside(top, real) &&
    real !== realOf(import.meta.filename) &&
    !KEPT.test(path.relative(top, real).replaceAll('\\', '/'))
  );
}

const deny = (reason) => ({ decision: 'deny', reason });
const PASS = { decision: 'allow' };
const ASK = { decision: 'force_ask', reason: 'The owner is asked first.' };

function judgeEdit(input, policy) {
  const file = realOf(path.resolve(policy.root, pathOf(input.toolCall.args)));
  if (isInside(realOf(policy.own), file)) {
    return deny(OWN);
  }
  if (path.relative(realOf(policy.root), file).replaceAll('\\', '/').toLowerCase() === THREAT_DOC) {
    return deny(CONFIRMED);
  }
  if (input.artifactDirectoryPath && isInside(realOf(input.artifactDirectoryPath), file)) {
    return PASS;
  }
  if (policy.mode === 'plan') {
    return deny(PLAN);
  }
  return policy.mode === 'auto' || (policy.mode === 'acceptEdits' && isFree(policy.root, file)) ? PASS : ASK;
}

export function judge(input, policy) {
  const { name, args } = input.toolCall ?? {};
  if (EDIT_TOOLS.has(name)) {
    return judgeEdit(input, policy);
  }
  if (!SHELL_TOOLS.has(name)) {
    return PASS;
  }
  if (policy.mode === 'plan') {
    return deny(PLAN);
  }
  const command = String(args?.CommandLine ?? args?.Command ?? args?.Input ?? '');
  if (policy.deny.some((rule) => new RegExp(`^(?:${rule})$`, 'isu').test(command))) {
    return deny(RULES);
  }
  return policy.mode === 'auto' ? PASS : ASK;
}

export function eventOf(input, at) {
  const { conversationId: chat, rootConversationId: root = chat, toolCall } = input;
  return {
    at,
    event: input.hookEventName,
    chat,
    root,
    step: input.stepIdx,
    id: toolCall?.id,
    tool: toolCall?.name,
    ...(chat === root ? {} : { args: toolCall?.args }),
    ...(input.error ? { error: String(input.error).slice(0, 300) } : {}),
  };
}

function answer(text) {
  try {
    const folder = process.env[GUARD_ENV];
    const policy = JSON.parse(readFileSync(path.join(folder, POLICY_FILE), 'utf8'));
    const input = JSON.parse(text);
    appendFileSync(path.join(folder, EVENTS_FILE), `${JSON.stringify(eventOf(input, Date.now()))}\n`);
    return input.hookEventName === 'PreToolUse' ? judge(input, policy) : {};
  } catch {
    return deny('The guard of this chat could not read its rules, so nothing runs.');
  }
}

function isMain() {
  try {
    return realpathSync(import.meta.filename) === realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isMain()) {
  process.stdout.write(JSON.stringify(answer(readFileSync(0, 'utf8'))));
}
