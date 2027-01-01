import { createHash } from 'node:crypto';
import { limited, line, must, read, refuse, run, saidOf } from './git-run.mjs';
import { isIn, keep, lonelyOf } from './git-keep.mjs';
import { branchOf, headOf, mainOf, nameOf, remoteOf, shaOf, targetOf, tipOf } from './git-names.mjs';
import { clashesOf, orphansOf, refExists, shownUrl } from './git-read.mjs';
import { isBusy } from './git-live.mjs';
import { statusOf } from './git-status.mjs';
import { broughtBack, leaveHere, mustBeAt, notMerging, saveWork, stashPop } from './git-commit.mjs';

const HOOK_MS = 30 * 60e3;
const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const agentWords = ({ role, ticket }) => (ticket ? `The ${role} of #${ticket}` : 'An agent');

const holderOf = (all, place, name) =>
  all.places.find((one) => one.fam === place.fam && one.branch === name && one.id !== place.id);

export async function clashOfMove(cwd, status, sha) {
  if (!status.head || status.files.length === 0) {
    return [];
  }
  const moved = new Set((await read(cwd, 'diff', '--name-only', '-z', status.head, sha)).split('\0').filter(Boolean));
  const theirs = new Set((await read(cwd, 'ls-tree', '-r', '-z', '--name-only', sha)).split('\0'));
  return status.files
    .filter(
      (one) => moved.has(one.path) || (one.from && moved.has(one.from)) || (one.s === 'U' && theirs.has(one.path)),
    )
    .map((one) => one.path);
}

export async function lookHere({ cwd }) {
  const status = await statusOf(cwd);
  const remote = await remoteOf(cwd, status.branch);
  const files = status.files.map((one) => `${one.s}${one.staged ? '+' : '-'}${one.path}`);
  return {
    branch: status.branch,
    head: status.head,
    n: status.files.length + status.more,
    staged: status.files.filter((one) => one.staged).length,
    remote,
    url: remote ? shownUrl(await line(cwd, 'remote', 'get-url', remote)) : null,
    stamp: createHash('sha1')
      .update([status.branch, status.head, ...files].join('\0'))
      .digest('hex'),
  };
}

export async function lookCheckout({ cwd, place, all, body }) {
  const target = await targetOf(cwd, body.to);
  const status = await statusOf(cwd);
  const holder = target.kind === 'head' ? holderOf(all, place, target.name) : null;
  return {
    holder: holder
      ? { id: holder.id, name: holder.name, agent: holder.agent, busy: isBusy(holder.agent), tip: target.sha }
      : null,
    n: status.files.length,
    clash: await clashOfMove(cwd, status, target.sha),
    orphans:
      status.branch || !status.head
        ? []
        : await orphansOf(cwd, status.head, target.kind === 'commit' ? [target.sha] : []),
  };
}

const WAYS = new Set(['clean', 'take', 'stash']);

export async function checkout({ cwd, place, all, body }) {
  await notMerging(cwd);
  const how = WAYS.has(body.how) ? body.how : 'clean';
  const target = await targetOf(cwd, body.to);
  const holder = target.kind === 'head' ? holderOf(all, place, target.name) : null;
  if (holder) {
    refuse(`${target.name} is in use in ${holder.name}. Git lets one folder hold a branch at a time.`);
  }
  const status = await statusOf(cwd);
  if (status.files.length > 0 && how === 'clean') {
    refuse(`You have ${many(status.files.length, 'uncommitted file')}. Say what should happen to them first.`);
  }
  const loose =
    status.branch || !status.head
      ? []
      : await orphansOf(cwd, status.head, target.kind === 'commit' ? [target.sha] : []);
  if (loose.length > 0 && body.leave !== true) {
    refuse(`${many(loose.length, 'commit')} here would be left on no branch. Give them a branch first.`);
  }
  if (loose.length > 0) {
    await keep(
      cwd,
      {
        type: 'commits',
        what: `${many(loose.length, 'commit')} from no branch`,
        why: 'Left on a detached head',
        place: place.id,
      },
      { parents: [status.head] },
    );
  }
  const from = status.branch ? { kind: 'head', name: status.branch } : { kind: 'commit', name: status.head };
  const local = target.kind === 'remote' ? target.name.split('/').slice(1).join('/') : target.name;
  const known = target.kind === 'remote' && (await tipOf(cwd, 'head', local));
  if (known && holderOf(all, place, local)) {
    refuse(`${local} is in use in ${holderOf(all, place, local).name}.`);
  }
  const args = {
    head: ['checkout', target.name, '--'],
    remote: known
      ? ['checkout', local, '--']
      : ['checkout', '-b', nameOf(local), '--track', `refs/remotes/${target.name}`],
    tag: ['checkout', '--detach', target.sha, '--'],
    commit: ['checkout', '--detach', target.sha, '--'],
  }[target.kind];
  const left =
    how === 'stash' && status.files.length > 0
      ? await leaveHere(cwd, status, status.branch ?? status.head.slice(0, 7))
      : null;
  const done = await run(cwd, args, { timeoutMs: HOOK_MS });
  if (done.code !== 0) {
    refuse(`git did not check it out, and ${await broughtBack(cwd, left)}:\n${saidOf(done)}`);
  }
  const branch = await branchOf(cwd);
  const files = left
    ? ` ${many(left.n, 'file')} stayed behind in a stash.`
    : status.files.length > 0
      ? ` ${many(status.files.length, 'file')} came along.`
      : '';
  return {
    say: `${branch ? `Now on ${branch}.` : `Now at ${target.kind === 'tag' ? target.name : target.sha.slice(0, 7)}, on no branch.`}${files}`,
    branch,
    undo: from.name ? { act: 'goBack', to: from, stash: left?.sha ?? null } : null,
  };
}

export async function goBack(context) {
  const { cwd, body } = context;
  const status = await statusOf(cwd);
  const done = await checkout({ ...context, body: { to: body.to, how: status.files.length > 0 ? 'take' : 'clean' } });
  if (body.stash) {
    await stashPop({ cwd, body: { id: body.stash } });
  }
  return { say: done.say };
}

export async function createBranch({ cwd, body }) {
  const name = nameOf(body.name);
  if (await tipOf(cwd, 'head', name)) {
    refuse('This branch exists already.');
  }
  const head = await headOf(cwd);
  const at = body.at ? await targetOf(cwd, body.at) : { sha: head };
  if (!at.sha) {
    refuse('There is no commit yet to start a branch at.');
  }
  const from = await branchOf(cwd);
  const go = body.go === true && at.sha === head;
  await must(cwd, go ? ['checkout', '--no-track', '-b', name] : ['branch', '--no-track', name, at.sha], {
    timeoutMs: HOOK_MS,
  });
  return {
    say: go ? `Created ${name}. You are on it.` : `Created ${name}.`,
    name,
    on: go,
    undo: {
      act: 'uncreate',
      name,
      sha: at.sha,
      back: go ? (from ? { kind: 'head', name: from } : { kind: 'commit', name: head }) : null,
    },
  };
}

export async function uncreate({ cwd, body }) {
  const name = nameOf(body.name);
  if ((await tipOf(cwd, 'head', name)) !== shaOf(body.sha)) {
    refuse('The branch has moved in between, so it stays.');
  }
  if (body.back) {
    const to = await targetOf(cwd, body.back);
    if (to.sha !== (await headOf(cwd)) || (await branchOf(cwd)) !== name) {
      refuse('You have moved in between, so the branch stays.');
    }
    await must(cwd, to.kind === 'head' ? ['checkout', to.name, '--'] : ['checkout', '--detach', to.sha, '--']);
  }
  await must(cwd, ['update-ref', '-d', `refs/heads/${name}`, body.sha]);
  return { say: `${name} is gone again.` };
}

async function freeBranch({ cwd, place, all }, name, { here = false } = {}) {
  const sha = (await tipOf(cwd, 'head', name)) || refuse(`This repo has no branch ${name}.`);
  if (name === (await mainOf(cwd))) {
    refuse(`${name} is the default branch, so it stays as it is.`);
  }
  const holder = all.places.find((one) => one.fam === place.fam && one.branch === name);
  if (isBusy(holder?.agent)) {
    refuse(`${agentWords(holder.agent)} works on ${name}.`);
  }
  if (place.fam === 'main' && all.bases.has(name)) {
    refuse(`The swarm of ${all.bases.get(name)} lands its tickets on ${name}.`);
  }
  if (holder && !(here && !holder.agent)) {
    refuse(holder.id === place.id ? `${name} is checked out here.` : `${name} is in use in ${holder.name}.`);
  }
  return sha;
}

export async function renameBranch(context) {
  const { cwd, body } = context;
  const [name, to] = [nameOf(body.name), nameOf(body.to)];
  await freeBranch(context, name, { here: true });
  if (await tipOf(cwd, 'head', to)) {
    refuse('This branch exists already.');
  }
  await must(cwd, ['branch', '-m', name, to]);
  await run(cwd, ['branch', '--unset-upstream', to]);
  return { say: `Renamed to ${to}.`, undo: { act: 'renameBranch', name: to, to: name } };
}

export async function lookDelete({ cwd, body }) {
  const name = nameOf(body.name);
  const sha = (await tipOf(cwd, 'head', name)) || refuse(`This repo has no branch ${name}.`);
  return { lonely: await lonelyOf(cwd, sha, { without: [name] }) };
}

export async function deleteBranch(context) {
  const { cwd, place, body } = context;
  const name = nameOf(body.name);
  const sha = await freeBranch(context, name);
  const up = await line(cwd, 'for-each-ref', '--format=%(upstream)', `refs/heads/${name}`);
  const id = await keep(
    cwd,
    { type: 'branch', what: `The branch ${name}`, why: 'Deleted', name, up, place: place.id },
    { parents: [sha] },
  );
  if ((await tipOf(cwd, 'head', name)) !== sha) {
    refuse(`${name} moved in between, so it stays.`);
  }
  await must(cwd, ['branch', '-D', '--', name]);
  return { say: `Deleted ${name} on this PC.`, undo: { act: 'restore', id } };
}

export async function lookMerge({ cwd, body }) {
  const from = await targetOf(cwd, body.from);
  const head = (await headOf(cwd)) || refuse('There is no commit here yet.');
  const base = await line(cwd, 'merge-base', head, from.sha);
  const [news, own, files, clash] = await Promise.all([
    read(cwd, 'log', '-n', '200', '--format=%H%x09%s', from.sha, '--not', head),
    read(cwd, 'rev-list', '--count', from.sha, '--not', head),
    base ? read(cwd, 'diff', '--name-only', '-z', base, from.sha) : '',
    clashesOf(cwd, head, from.sha),
  ]);
  return {
    n: Number(own.trim()),
    news: news
      .split(/\r?\n/u)
      .filter(Boolean)
      .map((row) => ({ sha: row.split('\t')[0], msg: row.split('\t').slice(1).join('\t') })),
    files: files.split('\0').filter(Boolean).length,
    straight: base === head,
    clash,
  };
}

export async function merge(context) {
  const { cwd, place, all, body } = context;
  await notMerging(cwd);
  const into = (await branchOf(cwd)) ?? refuse('No branch is checked out here.');
  const from = await targetOf(cwd, body.from);
  const holder = from.kind === 'head' ? holderOf(all, place, from.name) : null;
  if (isBusy(holder?.agent)) {
    refuse(`${agentWords(holder.agent)} still works on ${from.name}.`);
  }
  const old = await headOf(cwd);
  if (await isIn(cwd, from.sha, old)) {
    return { say: `${into} already has everything of ${from.name}.`, tone: 'blue' };
  }
  const status = await statusOf(cwd);
  if (status.files.length > 0 && body.how !== 'stash') {
    refuse('Commit or stash your changes first: merging on top of them can mix them with the merge.');
  }
  const left = status.files.length > 0 ? await leaveHere(cwd, status, into) : null;
  const what = { head: 'branch', remote: 'remote-tracking branch', tag: 'tag', commit: 'commit' }[from.kind];
  const words = `Merge ${what} '${from.name}'${into === (await mainOf(cwd)) ? '' : ` into ${into}`}`;
  const done = await run(cwd, ['merge', '--no-edit', '-m', words, from.sha], { timeoutMs: HOOK_MS });
  const now = await statusOf(cwd);
  const clash = now.files.filter((one) => one.s === 'C').length;
  if (done.code !== 0 && clash === 0) {
    await run(cwd, ['merge', '--abort']);
    refuse(`git did not merge, and ${await broughtBack(cwd, left)}:\n${saidOf(done)}`);
  }
  if (clash > 0) {
    const stashed = left ? ' Your own files are in a stash.' : '';
    return { say: `Both branches changed the same lines in ${many(clash, 'file')}.${stashed}`, tone: 'red', clash };
  }
  return {
    say: `Merged ${from.name} into ${into}.${left ? ' Your files are in a stash.' : ''}`,
    undo: { act: 'moveBack', to: old, from: now.head },
  };
}

export async function stopMerge({ cwd, place }) {
  const theirs =
    (await line(cwd, 'rev-parse', '--verify', '--quiet', 'MERGE_HEAD')) || refuse('No merge is open here.');
  const head = await headOf(cwd);
  const status = await statusOf(cwd);
  const settled = status.files
    .filter((one) => one.s !== 'C' && one.s !== 'S' && !one.path.endsWith('/'))
    .map((one) => one.path);
  const open = status.files.filter((one) => one.s === 'C').map((one) => one.path);
  const saved = await saveWork(cwd, place, {
    type: 'merge',
    what: `Your choices in the merge into ${place.branch ?? 'no branch'}`,
    why: 'Merge stopped',
    theirs,
    head,
    settled,
    open,
  });
  await must(cwd, ['merge', '--abort']);
  await mustBeAt(cwd, head);
  return {
    say: `The merge is stopped, and ${place.branch ?? 'your commit'} is as it was. Your choices are in Kept copies.`,
    undo: saved ? { act: 'restore', id: saved.id } : null,
  };
}

const heldBy = (all, id) => all.places.find((one) => one.id === id);

export async function updateSubmodule({ all, body }) {
  const sub = heldBy(all, body.sub);
  const parent = heldBy(all, sub?.parent);
  if (sub?.kind !== 'submodule' || !parent) {
    refuse('This is not a submodule of the repo.');
  }
  const old = sub.at;
  if (!sub.gone) {
    const status = await statusOf(sub.path);
    if (status.files.length > 0) {
      refuse(`${sub.name} has uncommitted files. Commit or stash them first.`);
    }
    await notMerging(sub.path);
    const loose = sub.branch ? [] : await orphansOf(sub.path, sub.at, []);
    if (loose.length > 0) {
      await keep(
        sub.path,
        {
          type: 'commits',
          what: `${many(loose.length, 'commit')} from no branch`,
          why: 'Before the submodule was updated',
          place: sub.id,
        },
        { parents: [sub.at] },
      );
    }
  }
  await must(parent.path, ['submodule', 'update', '--init', '--checkout', '--', sub.name], { timeoutMs: HOOK_MS });
  const undo = old
    ? {
        act: 'goBack',
        place: sub.id,
        to: sub.branch ? { kind: 'head', name: sub.branch } : { kind: 'commit', name: old },
      }
    : null;
  return { say: `${sub.name} is now at ${sub.expects.slice(0, 7)}.`, undo };
}

export async function lookPush({ cwd, place, all }) {
  const branch = (await branchOf(cwd)) ?? refuse('No branch is checked out here.');
  const remote = (await remoteOf(cwd, branch)) ?? refuse('This repo has no remote.');
  const up = `refs/remotes/${remote}/${branch}`;
  const known = await refExists(cwd, up);
  const list = async (...args) =>
    (await read(cwd, 'log', '-n', '50', '--format=%H%x09%s', ...args))
      .split(/\r?\n/u)
      .filter(Boolean)
      .map((row) => ({ sha: row.split('\t')[0], msg: row.split('\t').slice(1).join('\t') }));
  const [mine, theirs] = await Promise.all([
    known ? list('HEAD', '--not', up) : list('HEAD', '--not', '--remotes'),
    known ? list(up, '--not', 'HEAD') : [],
  ]);
  const subs = all.places.filter((one) => one.parent === place.id && one.kind === 'submodule' && !one.gone);
  const loose = await limited(subs, 4, async (sub) => {
    const far = await read(sub.path, 'for-each-ref', '--contains', sub.expects, '--format=%(refname)', 'refs/remotes/');
    return far.trim() || !(await remoteOf(sub.path))
      ? null
      : { id: sub.id, name: sub.name, at: sub.expects, branch: sub.branch };
  });
  return {
    branch,
    remote,
    known,
    sha: known ? await line(cwd, 'rev-parse', up) : null,
    base: branch === (await mainOf(cwd)),
    mine,
    theirs,
    loose: loose.filter(Boolean),
  };
}
