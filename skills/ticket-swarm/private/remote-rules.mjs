import { apiPath, apiSends, graphqlText, namesGroup, readGh, rootFields } from '../../update-gh-board/gh-command.mjs';
import { gitCall } from './command-rules.mjs';
import { isHidden, isProgram, namesOf, programAt } from './shell-words.mjs';

const SETTINGS = 'a change of the git settings that stop a push';
const TOKEN = 'the GitHub token';
const LINKS = /^repos\/[^/]+\/[^/]+\/issues\/\d+\/(?:sub_issues|dependencies\/blocked_by)$/u;
const SETTING =
  /^(?:-u|--unset=)?\$?(?:\[?environment\]?::)?(?:env:[\\/]*)?GIT_(?:CONFIG_)?(?:COUNT|PARAMETERS|KEY_|VALUE_|\*)/iu;
const NO_SETTINGS = /^(?:-|-[0v]*i.*|--ignore-environment)$/su;
const PUSH_KEY = /^(?:remote\..+\.pushurl|url\..+\.(?:push)?insteadof)$/isu;
const READERS = new Set('grep egrep rg ag findstr select-string sls echo printf cat git'.split(' '));

function apiWrites(call, { orchestrator }) {
  const where = apiPath(call);
  if (call.unknown || call.words.length !== 1 || where.startsWith('$')) {
    return true;
  }
  if (where === 'graphql') {
    const read = rootFields(graphqlText(call) ?? '');
    return !read || read.writes || read.operations > 1;
  }
  return apiSends(call) && !(orchestrator && LINKS.test(where));
}

const showsToken = (args) =>
  (args.includes('auth') && (args.includes('token') || args.some((arg) => /^(?:-a?t|--show-token.*)$/u.test(arg)))) ||
  (args.includes('config') && args.some((arg) => /token/iu.test(arg)));

function brokenGh(args, role) {
  if (showsToken(args)) {
    return TOKEN;
  }
  const call = readGh(args);
  if (call.name === 'api' && call.known) {
    return apiWrites(call, role) ? 'gh api with a write or a path that cannot be read' : null;
  }
  return call.read || call.known ? null : `gh ${call.name}`;
}

function brokenGhIn(tokens, role) {
  const program = programAt(tokens);
  for (const [at, token] of tokens.entries()) {
    const args = tokens.slice(at + 1);
    const names = namesOf(token).includes('gh') && (at === program || namesGroup(args));
    const hides = at === program && isHidden(token) && args[0] === 'api' && apiSends(readGh(args));
    const rule = names || hides ? brokenGh(args, role) : null;
    if (rule) {
      return rule;
    }
  }
  return null;
}

const aimsPush = (name, value) => PUSH_KEY.test(name) && value !== undefined;

function setsPushAddress(args) {
  const { raw, rest } = gitCall(args);
  const inline = args.some((arg, at) => {
    const [name, ...value] = arg.replace(/^--config-env=/u, '').split('=');
    return (args[at - 1] === '-c' || arg.startsWith('--config-env=')) && aimsPush(name, value[0]);
  });
  const sets = raw === 'config' && rest.some((arg, at) => aimsPush(arg, rest[at + 1]));
  return inline || sets || (raw === 'remote' && rest[0] === 'set-url' && rest.includes('--push'));
}

function changesSettings(tokens, { orchestrator }) {
  const program = programAt(tokens);
  const before = tokens.slice(0, program);
  const env = before.findIndex((token) => isProgram(token, 'env'));
  if (!orchestrator && env >= 0 && before.slice(env + 1).some((token) => NO_SETTINGS.test(token))) {
    return true;
  }
  const reads = namesOf(tokens[program] ?? '').some((name) => READERS.has(name));
  return (
    (reads ? before : tokens).some((token) => SETTING.test(token)) ||
    tokens.some((token, at) => isProgram(token, 'git') && setsPushAddress(tokens.slice(at + 1)))
  );
}

export function brokenRemoteRule(commands, role) {
  for (const tokens of commands) {
    const rule = brokenGhIn(tokens, role) ?? (changesSettings(tokens, role) ? SETTINGS : null);
    if (rule) {
      return rule;
    }
  }
  return null;
}
