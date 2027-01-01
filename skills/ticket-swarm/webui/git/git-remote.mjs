import { must, refuse, run, saidOf, line } from './git-run.mjs';
import { isIn, keep } from './git-keep.mjs';
import { branchOf, headOf, mainOf, nameOf, remoteOf, tipOf } from './git-names.mjs';
import { statusOf } from './git-status.mjs';
import { notMerging } from './git-commit.mjs';
import { refExists } from './git-read.mjs';

const FAR_MS = 5 * 60e3;
const HOOK_MS = 60 * 60e3;
const URL_OK = /^(?:https?:\/\/[^\s-]\S*|ssh:\/\/[^\s-]\S*|[\w.]+@[\w.-]+:\S+|[A-Za-z]:[\\/][^\0]*|\/[^\0]+)$/u;
const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

async function alone(cwd) {
  const own = process.env.GIT_SSH_COMMAND || (await line(cwd, 'config', 'core.sshCommand'));
  return {
    GIT_ASKPASS: '',
    SSH_ASKPASS_REQUIRE: 'never',
    GIT_SSH_COMMAND: `${own || 'ssh'} -o BatchMode=yes -o ServerAliveInterval=20`,
  };
}

const far = async (cwd, args, timeoutMs = FAR_MS) => run(cwd, args, { env: await alone(cwd), timeoutMs });

async function fetchOnly(cwd) {
  const remote = (await remoteOf(cwd)) ?? refuse('This repo has no remote.');
  const done = await far(cwd, ['fetch', '--prune', '--quiet', remote]);
  if (done.code !== 0) {
    refuse(`git could not ask ${remote}:\n${saidOf(done)}`);
  }
  return remote;
}

export async function fetch({ cwd }) {
  const remote = await fetchOnly(cwd);
  return { say: `Asked ${remote}. None of your files changed.` };
}

const countOf = async (cwd, from, not) => Number(await line(cwd, 'rev-list', '--count', from, '--not', not)) || 0;

async function pulled(cwd) {
  await notMerging(cwd);
  const branch = (await branchOf(cwd)) ?? refuse('No branch is checked out here.');
  const remote = await fetchOnly(cwd);
  const up = `refs/remotes/${remote}/${branch}`;
  if (!(await refExists(cwd, up))) {
    return { n: 0, branch, known: false };
  }
  const n = await countOf(cwd, up, 'HEAD');
  if (n === 0) {
    return { n, branch, known: true };
  }
  const old = await headOf(cwd);
  const straight = await isIn(cwd, old, up);
  const status = await statusOf(cwd);
  if (!straight && status.files.length > 0) {
    refuse('Both sides have new commits, so this is a merge. Commit or stash your changes first.');
  }
  const done = await run(cwd, ['merge', '--no-edit', ...(straight ? ['--ff-only'] : []), up], { timeoutMs: HOOK_MS });
  const now = await statusOf(cwd);
  const clash = now.files.filter((one) => one.s === 'C').length;
  if (done.code !== 0 && clash === 0) {
    await run(cwd, ['merge', '--abort']);
    refuse(`git did not pull, and nothing changed:\n${saidOf(done)}`);
  }
  return {
    n,
    branch,
    known: true,
    clash,
    files: status.files.length,
    undo: clash ? null : { act: 'moveBack', to: old, from: now.head },
  };
}

export async function pull({ cwd }) {
  const { n, clash, files, undo = null } = await pulled(cwd);
  if (clash) {
    return { say: `Both sides changed the same lines in ${many(clash, 'file')}.`, tone: 'red', clash };
  }
  const own = files ? ` Your ${many(files, 'uncommitted file')} stayed as they were.` : '';
  return { say: n ? `Pulled ${many(n, 'commit')}.${own}` : 'Nothing to pull.', undo };
}

export async function push({ cwd, place, body }) {
  if (body.sure !== true) {
    refuse('Confirm the push first.');
  }
  const branch = (await branchOf(cwd)) ?? refuse('No branch is checked out here.');
  await notMerging(cwd);
  const remote = (await remoteOf(cwd, branch)) ?? refuse('This repo has no remote.');
  const up = `refs/remotes/${remote}/${branch}`;
  const known = await refExists(cwd, up);
  const n = known ? await countOf(cwd, 'HEAD', up) : 0;
  const args = ['push', '--porcelain', '-u'];
  if (body.replace === true) {
    if (branch === (await mainOf(cwd))) {
      refuse('Replacing what is on origin is not offered on the default branch.');
    }
    if (body.typed !== branch) {
      refuse('Type the branch name to go on.');
    }
    const sha = known ? await line(cwd, 'rev-parse', up) : refuse('This branch is not on origin yet.');
    await keep(
      cwd,
      {
        type: 'commits',
        what: `${remote}/${branch} before the force push`,
        why: 'Replaced on origin',
        place: place.id,
      },
      { parents: [sha] },
    );
    args.push(`--force-with-lease=refs/heads/${branch}:${sha}`);
  }
  const done = await far(cwd, [...args, remote, `refs/heads/${branch}:refs/heads/${branch}`], HOOK_MS);
  if (done.code !== 0) {
    refuse(`${remote} did not take it:\n${saidOf(done)}`);
  }
  if (body.replace === true) {
    return { say: `Replaced ${remote}/${branch}. The old commits are in Kept copies on this PC.` };
  }
  return {
    say: known ? (n ? `Pushed ${many(n, 'commit')}.` : 'Nothing to push.') : `Published ${branch} on ${remote}.`,
  };
}

export async function deleteFar({ cwd, place, body }) {
  const [remote, ...rest] = nameOf(body.name).split('/');
  const branch = rest.join('/');
  if (remote !== (await remoteOf(cwd))) {
    refuse('This is not a branch on the remote of this repo.');
  }
  if (branch === (await mainOf(cwd))) {
    refuse('This is the default branch, so it stays.');
  }
  if (body.typed !== branch) {
    refuse('Type the branch name to go on.');
  }
  const sha = (await tipOf(cwd, 'remote', `${remote}/${branch}`)) || refuse('This branch is not on origin any more.');
  await keep(
    cwd,
    {
      type: 'commits',
      what: `${remote}/${branch}, as it was`,
      why: 'Deleted on origin',
      name: branch,
      place: place.id,
    },
    { parents: [sha] },
  );
  const done = await far(
    cwd,
    ['push', `--force-with-lease=refs/heads/${branch}:${sha}`, remote, `:refs/heads/${branch}`],
    HOOK_MS,
  );
  if (done.code !== 0) {
    refuse(`${remote} did not delete it:\n${saidOf(done)}`);
  }
  return { say: `Deleted ${remote}/${branch}. A copy of its last commit is in Kept copies.` };
}

export async function addRemote({ cwd, place, body }) {
  const url = String(body.url ?? '').trim();
  if (!URL_OK.test(url)) {
    refuse('Give a full address, such as https://github.com/me/my-repo or git@github.com:me/my-repo.');
  }
  if (await remoteOf(cwd)) {
    refuse('This repo has a remote already.');
  }
  await must(cwd, ['remote', 'add', '--', 'origin', url]);
  return { say: `${place.name} now has a remote. Publish the branch to send it.` };
}
