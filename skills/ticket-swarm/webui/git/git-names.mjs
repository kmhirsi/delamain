import { line, refuse } from './git-run.mjs';

const NAME_MAX = 200;
const SHA = /^[0-9a-f]{7,64}$/u;
const SPACES = { head: 'refs/heads/', remote: 'refs/remotes/', tag: 'refs/tags/' };
const BAD = /[\s~^:?*[\\\p{Cc}]|\.\.|\/\/|@\{|(?:^|\/)\.|^[-/]|[/.]$|\.lock(?:\/|$)/u;

export const isName = (name) =>
  typeof name === 'string' &&
  name.length > 0 &&
  name.length <= NAME_MAX &&
  !BAD.test(name) &&
  !/^(?:HEAD|@)$/u.test(name);

export function nameOf(name) {
  return isName(name) ? name : refuse('This is not a name that git takes for a branch.');
}

export const shaOf = (sha) => (typeof sha === 'string' && SHA.test(sha) ? sha : refuse('This is not a commit id.'));

export async function tipOf(cwd, kind, name) {
  if (kind === 'commit') {
    return line(cwd, 'rev-parse', '--verify', '--quiet', `${shaOf(name)}^{commit}`);
  }
  if (!Object.hasOwn(SPACES, kind)) {
    refuse('Give a branch, a tag or a commit.');
  }
  return line(cwd, 'rev-parse', '--verify', '--quiet', `${SPACES[kind]}${nameOf(name)}^{commit}`);
}

export async function targetOf(cwd, asked) {
  const { kind, name } = asked ?? {};
  const sha = await tipOf(cwd, kind, name);
  return sha ? { kind, name, sha } : refuse(`This repo has no ${kind === 'head' ? 'branch' : kind} ${name}.`);
}

export const headOf = async (cwd) => line(cwd, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}');

export const branchOf = async (cwd) => (await line(cwd, 'symbolic-ref', '--quiet', '--short', 'HEAD')) || null;

export async function remoteOf(cwd, branch = null) {
  const names = (await line(cwd, 'remote')).split(/\r?\n/u).filter(Boolean);
  const own = branch ? await line(cwd, 'config', '--get', `branch.${branch}.remote`) : '';
  return [own, 'origin', ...names].find((name) => names.includes(name)) ?? null;
}

export async function mainOf(cwd) {
  const remote = await remoteOf(cwd);
  const far = remote ? await line(cwd, 'symbolic-ref', '--quiet', '--short', `refs/remotes/${remote}/HEAD`) : '';
  const named = far.startsWith(`${remote}/`) ? far.slice(remote.length + 1) : '';
  const heads = (await line(cwd, 'for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads/')).split(/\r?\n/u);
  return [named, 'main', 'master', heads[0]].find((name) => name && heads.includes(name)) ?? named ?? '';
}
