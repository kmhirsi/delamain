import { levelOf } from '../../mcp/app-acts.mjs';

const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const head = (name) => ({ kind: 'head', name });
const refuse = (words) => {
  throw new Error(words);
};
const onBranch = (here) => here.branch ?? refuse('No branch is checked out here.');

const FACTS = {
  run_app: () => ({
    title: 'Start the app',
    detail: 'It starts what the Run app button starts, in a terminal below.',
    button: 'Start it',
  }),
  pause_run: ({ act }) => ({
    title: `Pause the run of #${act.ticket}`,
    detail: 'Its agents stop after the step they are on.',
    button: 'Pause it',
  }),
  resume_run: ({ act }) => ({
    title: `Resume the run of #${act.ticket}`,
    detail: 'Its agents go on, and cost tokens again.',
    button: 'Resume it',
  }),
  create_branch: ({ act, here }) => ({
    title: 'Create a branch and go to it',
    subject: act.name,
    detail: `from ${here.branch ?? here.head?.slice(0, 7) ?? 'here'}, in this folder`,
    tail: 'You can undo this.',
    button: 'Create it',
    body: { act: 'createBranch', name: act.name, go: true },
  }),
  switch_branch: async ({ act, here, look }) => {
    if (here.branch === act.name) {
      refuse(`You are on ${act.name} already.`);
    }
    const to = head(act.name);
    const { holder, n, clash } = await look('checkout', { to });
    if (holder) {
      refuse(`${act.name} is in use in ${holder.name}. Git lets one folder hold a branch at a time.`);
    }
    const how = n === 0 ? 'clean' : clash.length > 0 ? 'stash' : 'take';
    const files = {
      clean: `from ${here.branch ?? 'no branch'}`,
      take: `${many(n, 'uncommitted file')} come along`,
      stash: `${many(n, 'uncommitted file')} stay behind in a stash`,
    }[how];
    return {
      title: 'Go to a branch',
      subject: act.name,
      detail: files,
      tail: 'You can undo this.',
      button: 'Go to it',
      body: { act: 'checkout', to, how },
    };
  },
  commit: ({ act, here }) => {
    const n = here.staged || here.n || refuse('There is nothing to commit.');
    return {
      title: `Commit ${many(n, here.staged ? 'staged file' : 'changed file')}`,
      subject: act.message,
      detail: `on ${here.branch ?? 'no branch'}`,
      tail: 'You can undo this.',
      button: 'Commit',
      body: { act: 'commit', message: act.message },
    };
  },
  stash: ({ act, here }) => ({
    title: `Put ${many(here.n || refuse('There is nothing to stash.'), 'uncommitted file')} away`,
    subject: act.message,
    detail: 'in a stash',
    tail: 'You can undo this.',
    button: 'Stash',
    body: { act: 'stashAll', message: act.message },
  }),
  pull: ({ here }) => ({
    title: 'Pull the new commits',
    subject: onBranch(here),
    detail: `from ${here.url ?? here.remote ?? refuse('This repo has no remote.')}`,
    button: 'Pull',
    body: { act: 'pull' },
  }),
  push: async ({ here, look }) => {
    const branch = onBranch(here);
    const { mine, theirs, remote, known, base } = await look('push');
    if (theirs.length > 0) {
      refuse(`${remote} has ${many(theirs.length, 'commit')} that you do not have. Pull first.`);
    }
    if (known && mine.length === 0) {
      refuse(`${remote} has everything of ${branch} already.`);
    }
    return {
      title: known ? `Push ${many(mine.length, 'commit')} to ${remote}` : `Publish ${branch} on ${remote}`,
      subject: branch,
      detail: `to ${here.url ?? remote}${base ? ', the default branch' : ''}`,
      tail: 'It leaves this PC, and there is no undo.',
      button: 'Push',
      body: { act: 'push', sure: true },
    };
  },
  merge_branch: async ({ act, here, look }) => {
    const into = onBranch(here);
    if (here.n > 0) {
      refuse('Commit or stash your changes first.');
    }
    const from = head(act.name);
    const { n, clash } = await look('merge', { from });
    if (n === 0) {
      refuse(`${into} already has everything of ${act.name}.`);
    }
    const clashes = clash.length > 0 ? ` Both changed the same lines in ${many(clash.length, 'file')}.` : '';
    return {
      title: `Merge ${many(n, 'commit')} into ${into}`,
      subject: act.name,
      detail: `into ${into}, in this folder`,
      tail: clashes ? `${clashes.trim()} You settle them in the Git view.` : 'You can undo this until you push.',
      button: 'Merge',
      body: { act: 'merge', from },
    };
  },
  delete_branch: async ({ act, look }) => {
    const { lonely } = await look('delete', { name: act.name });
    const n = Array.isArray(lonely) ? lonely.length : Number(lonely);
    return {
      title: 'Delete a branch of this PC',
      subject: act.name,
      detail: n > 0 ? `${many(n, 'commit')} on no other branch` : 'its commits are on other branches',
      tail: 'A copy is kept for 30 days, and you can undo this.',
      button: 'Delete',
      body: { act: 'deleteBranch', name: act.name },
    };
  },
};

const PLAIN = new Set(['run_app', 'pause_run', 'resume_run']);

const need = (done) => (done.ok ? done : refuse(done.error));

export function petActs(git) {
  const look = async (what, args = {}) => need(await git.look({ ...args, what }));

  async function factsOf(act) {
    if (levelOf(act.action) === 'page') {
      return {};
    }
    if (PLAIN.has(act.action)) {
      return FACTS[act.action]({ act });
    }
    if (!git) {
      refuse('Git is not ready here.');
    }
    const here = await look('here');
    return { ...(await FACTS[act.action]({ act, here, look })), stamp: here.stamp };
  }

  async function prepare(act) {
    try {
      return { state: 'open', facts: await factsOf(act) };
    } catch (error) {
      return { state: 'failed', say: error.message };
    }
  }

  async function perform({ act, facts }) {
    const now = await prepare(act);
    if (now.state !== 'open') {
      return now;
    }
    if (JSON.stringify(now.facts) !== JSON.stringify(facts)) {
      return { ...now, moved: true };
    }
    const done = await git.act(facts.body);
    return done.ok
      ? { state: 'done', say: done.say, tone: done.tone ?? null, undo: done.undo ?? null }
      : { state: 'failed', say: done.error };
  }

  async function undo(body) {
    const done = await git.act(body);
    return done.ok ? { state: 'undone', say: done.say ?? 'Undone.' } : { state: 'done', undo: null, say: done.error };
  }

  return { prepare, perform, undo, byPage: (act) => levelOf(act.action) === 'page' || PLAIN.has(act.action) };
}
