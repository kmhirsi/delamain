import { h, icon } from '../../shell/dom.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { sayToast, undoToast } from '../../shell/toast.mjs';
import { ask } from './git-ask.mjs';
import { mergeWhy } from './git-menus.mjs';
import { readDisk, readTrees, readView } from './git-load.mjs';
import { openDialog } from './git-overlay.mjs';
import { loss, many, sizeWords } from './git-parts.mjs';
import { look, redraw, say, send } from './git-send.mjs';
import { D, S, choose, conflicts, fam, mbOf, place, places, sumOf, verdicts, who, work } from './git-state.mjs';

const LOSSES = [
  ['Discard, delete a new file', 'Nothing', 'Asks, saves a copy, offers Undo', 'kept'],
  ['Drop a stash, delete a branch, amend', 'A trace that is hard to find', 'Names what goes, saves a copy', 'kept'],
  ['Stop a merge', 'Nothing of your choices', 'Saves your choices', 'kept'],
  ['Leave a detached head with commits', 'A trace that is hard to find', 'Asks for a branch first', 'kept'],
  ['Switch branch with changes', 'Your files, or it refuses', 'Asks: take along, leave here, commit', 'safe'],
  [
    'Force push, delete a branch on origin',
    'Nothing on origin',
    'You type the name. Refused on the default branch, or if origin moved',
    'lost',
  ],
  [
    'Remove an unused worktree or branch',
    'The commits, for a while',
    'Shows what goes, saves the branch and what is not committed, takes links off first',
    'kept',
  ],
  ['Reset everything, clean ignored files, force-remove a worktree', 'Nothing', 'Not offered here', null],
  ['Any change where an agent works', 'It depends', 'Off until the agent stops', null],
];

const cell = (tag, ...kids) => h(tag, {}, ...kids);

function lossTable() {
  return h(
    'table',
    { class: 'g-loss' },
    h(
      'thead',
      {},
      h('tr', {}, cell('th', 'Act'), cell('th', 'What git alone keeps'), cell('th', 'What Delamain does')),
    ),
    h(
      'tbody',
      {},
      ...LOSSES.map(([act, git, ours, level]) =>
        h(
          'tr',
          {},
          cell('td', act),
          cell('td', git),
          cell(
            'td',
            ours,
            level ? h('br', {}) : null,
            level ? loss(level, level === 'lost' ? 'Cannot be undone on origin' : undefined) : null,
          ),
        ),
      ),
    ),
  );
}

const itemPlace = (one) => places().find((p) => p.id === one.place) ?? null;

function itemRow(one) {
  const tree = itemPlace(one);
  const gone = Boolean(tree?.gone);
  let words = 'Branch';
  if (tree) {
    words = gone ? 'The note in git' : 'Folder';
  }
  const lost = one.saved?.length > 0 ? `Also saved: ${one.saved.slice(0, 4).join(', ')}` : '';
  const rest = one.going?.length > 0 ? `Goes for good: ${one.going.slice(0, 6).join(', ')}` : '';
  return h(
    'li',
    { 'data-sort': one.sort },
    icon(tree ? (gone ? 'ghost' : 'worktree') : 'branch'),
    h('b', {}, one.name),
    h(
      'span',
      {},
      words,
      tree && one.branch ? ' and branch ' : '',
      tree && one.branch ? h('code', {}, one.branch) : null,
    ),
    h('em', {}, mbOf(one) > 0 ? sizeWords(mbOf(one)) : ''),
    one.sort === 'look' ? h('small', { class: 'c-amber' }, icon('eye'), one.why) : null,
    lost ? h('small', {}, icon('security'), lost) : null,
    rest ? h('small', { class: 'c-amber' }, icon('trash'), rest) : null,
    one.repos?.length > 0
      ? h(
          'small',
          { class: 'c-red' },
          icon('need'),
          `Holds another git repo (${one.repos.join(', ')}), so this folder stays.`,
        )
      : null,
  );
}

function stepsOf(list) {
  const folders = list.filter((one) => itemPlace(one) && !itemPlace(one).gone);
  const work1 = folders.filter((one) => one.n > 0 || one.saved?.length > 0);
  const links = folders.reduce((sum, one) => sum + (one.links ?? 0), 0);
  const heads = list.filter((one) => one.branch && one.branch !== D.fams.main?.main);
  return [
    work1.length > 0
      ? ['stash', `Save what is not committed in ${many(work1.length, 'folder')}`, 'It goes to Kept copies.']
      : null,
    links > 0
      ? ['unlink', `Take off ${many(links, 'link')} to shared packages`, 'The link goes, the shared folder stays.']
      : null,
    folders.length > 0
      ? [
          'trash',
          `Remove ${many(folders.length, 'folder')}, without force`,
          'If something changed in between, git refuses and the folder stays.',
        ]
      : null,
    heads.length > 0
      ? ['branch', `Delete ${many(heads.length, 'branch', 'branches')} on this PC`, 'The last commit of each is kept.']
      : null,
  ].filter(Boolean);
}

async function removeAll(list) {
  S.busy = 'clean';
  S.dlg = null;
  const kept = [];
  const refused = [];
  let mb = 0;
  let n = 0;
  redraw();
  const removeNext = async ([one, ...rest]) => {
    if (!one) {
      return;
    }
    S.cleaning = { at: list.length - rest.length, of: list.length, name: one.name };
    redraw();
    const done = await ask('/git/act', { act: 'clean', place: S.place, id: one.id, looked: true });
    if (done.error) {
      refused.push([one.name, done.error]);
    } else {
      n += 1;
      mb += mbOf(one);
      kept.push(...[done.kept].flat().filter(Boolean));
    }
    await removeNext(rest);
  };
  await removeNext(list);
  Object.assign(S, { busy: null, cleaning: null, picks: [] });
  if (n > 0) {
    const words = `Removed ${many(n, 'item')}, ${sizeWords(mb)} freed.${kept.length > 0 ? ' A copy is in Kept copies.' : ''}`;
    if (kept.length > 0) {
      undoToast(words, async () => {
        const back = await ask('/git/act', { act: 'restore', place: S.place, ids: kept });
        say(back.error ?? back.say, back.error ? 'red' : 'green');
        await readView();
        void readTrees();
      });
    } else {
      say(words);
    }
  }
  for (const [name, why] of refused.slice(0, 3)) {
    sayToast(`${name} stays. ${why}`, 'red', 15e3);
  }
  await readView();
  await readTrees();
  void readDisk(true);
  redraw();
}

async function runAct(id, action, args, words) {
  const { agent } = places().find((one) => one.id === id);
  try {
    await D.nav.post('/action', { key: agent.key, action, args });
    say(words);
  } catch (error) {
    say(failureOf(error), 'red');
  }
  S.dlg = null;
  await readView();
}

const FRESH = {
  sel: null,
  box: null,
  look: null,
  only: null,
  part: null,
  find: '',
  commit: null,
  stash: null,
  cmp: null,
  cmpOpen: false,
  dock: null,
  open: false,
  menu: null,
  dlg: null,
  tray: false,
};

export const moreActs = (goTab) => ({
  none() {},
  tab(id) {
    Object.assign(S, {
      open: false,
      find: '',
      only: null,
      dock: null,
      cmp: null,
      cmpOpen: false,
      menu: null,
      box: null,
      tray: false,
    });
    goTab(id);
  },
  openChanges() {
    if (S.tab !== 'changes') {
      goTab('changes');
    }
  },
  async place(id) {
    const other = id !== S.place;
    Object.assign(S, FRESH, other ? { place: id, msg: '', amend: false } : {});
    goTab('changes');
    if (other) {
      redraw();
      await readView();
    }
  },
  back() {
    S.open = false;
  },
  hist(how) {
    Object.assign(S, { hist: how, histMost: 120 });
  },
  histMore() {
    S.histMost += 200;
  },
  showCommit(sha) {
    Object.assign(S, {
      menu: null,
      commit: sha,
      open: true,
      box: null,
      only: null,
      cmp: null,
      cmpOpen: false,
      dock: null,
    });
    goTab('history');
  },
  stash(id) {
    Object.assign(S, { stash: id, open: true, box: null, only: null });
  },
  closeMenu() {
    Object.assign(S, { menu: null, find: '' });
  },
  closeDlg() {
    S.dlg = null;
  },
  async go() {
    const { dlg } = S;
    if (dlg?.run) {
      await dlg.run();
      if (S.dlg === dlg) {
        S.dlg = null;
      }
      redraw();
    }
  },
  lines(how) {
    choose({ lines: how });
  },
  compare(arg) {
    const at = arg.indexOf('|');
    Object.assign(S, {
      cmp: { a: arg.slice(0, at), b: arg.slice(at + 1) },
      cmpOpen: true,
      dock: null,
      box: null,
      only: null,
      part: null,
      menu: null,
      dlg: null,
    });
    goTab('branches');
  },
  cmpWith(name) {
    Object.assign(S, { cmp: { a: name, b: null }, cmpOpen: false, dock: null, menu: null });
    choose({ lines: 'picture' });
    goTab('branches');
  },
  cmpPick() {
    const stop = S.cmp && !S.cmp.b;
    Object.assign(S, { dock: null, cmp: stop ? null : { a: place().branch ?? fam().main, b: null } });
    choose({ lines: 'picture' });
  },
  cmpSwap() {
    S.cmp = { a: S.cmp.b, b: S.cmp.a };
    S.box = null;
  },
  cmpBack() {
    Object.assign(S, { cmp: null, cmpOpen: false, box: null, only: null });
  },
  dockOff() {
    Object.assign(S, { dock: null, cmp: null });
  },
  async remoteOf(id) {
    await this.place(id);
    this.remote();
  },
  ticket(id) {
    const { agent } = places().find((one) => one.id === id);
    D.nav.go(`#feature/${agent.feature}?sel=${agent.ticket}`);
  },
  ask(id) {
    const p = places().find((one) => one.id === id);
    D.nav.draft(
      `Look at the worktree ${p.path}${p.branch ? `, on the branch ${p.branch}` : ''}, where the ${who(p.agent)} works. Tell me what is left before it can commit, and which files it still changes. Change nothing there.`,
    );
  },
  askMerge() {
    const names = conflicts().map((x) => x.path);
    D.nav.draft(
      `Settle the merge of ${work().merge.from} into ${place().branch} in ${place().path}. Files in conflict: ${names.join(', ')}. Keep what both sides meant, show me the diff, and commit nothing.`,
    );
  },
  pause(id) {
    const { agent } = places().find((one) => one.id === id);
    openDialog({
      title: agent.feature ? `Pause the run of #${agent.feature}?` : 'Pause the run?',
      level: 'safe',
      body: [
        h(
          'p',
          {},
          'All agents of this run stop, and what they have written stays in their worktrees. Resume goes on from there.',
        ),
      ],
      run: async () => runAct(id, 'pause', { now: true }, 'The run stops. Its worktrees are free in a moment.'),
      acts: [{ act: 'go', label: 'Pause the run' }],
    });
  },
  async resume(id) {
    await runAct(id, 'resume', { all: false }, 'The run goes on. Its worktrees are read only again.');
  },
  stashDrop(id) {
    const one = fam().stashes.find((x) => x.id === id);
    openDialog({
      title: `Drop “${one.msg}”?`,
      level: 'kept',
      body: [h('p', {}, `${many(one.n, 'file')}${one.branch ? ` from ${one.branch}` : ''} leave the list of stashes.`)],
      run: async () => {
        const done = await send('stashDrop', { id });
        if (!done.error) {
          Object.assign(S, { stash: fam().stashes[0]?.id ?? null, open: false });
        }
      },
      acts: [{ act: 'go', label: 'Drop', cls: 'g-danger' }],
    });
  },
  lossSheet() {
    openDialog({ title: 'What can lose work', wide: true, done: 'Close', body: [lossTable()] });
  },
  async measure() {
    await readDisk(true);
  },
  pickClean(id) {
    S.picks = S.picks.includes(id) ? S.picks.filter((one) => one !== id) : [...S.picks, id];
  },
  pickSafe() {
    S.picks = verdicts()
      .filter((one) => one.sort === 'safe')
      .map((one) => one.id);
  },
  pickNone() {
    S.picks = [];
  },
  async previewClean() {
    const found = await look('clean', { ids: S.picks });
    if (found.error) {
      say(found.error, 'red');
      return;
    }
    const list = found.items.filter((one) => one.sort !== 'use' && !(one.repos?.length > 0));
    const mb = sumOf(list);
    openDialog({
      title: `Remove ${many(list.length, 'item')}, free ${sizeWords(mb)}?`,
      wide: true,
      level: 'kept',
      levelWords: 'Branches can be brought back for 30 days',
      body: [
        h('ul', { class: 'g-cp' }, ...found.items.map(itemRow)),
        h(
          'ol',
          { class: 'g-cs' },
          ...stepsOf(list).map(([mark, title, text]) =>
            h('li', {}, icon(mark), h('span', {}, h('b', {}, title), h('small', {}, text))),
          ),
        ),
      ],
      run: async () => removeAll(list),
      acts: [
        {
          act: 'go',
          label: `Remove, free ${sizeWords(mb)}`,
          cls: 'g-danger',
          off: list.length === 0,
          why: 'Nothing here can go',
        },
      ],
    });
    redraw();
  },
  dropped([a, b]) {
    const p = place();
    const f = fam();
    const into = (from, to) => {
      const why =
        to === p.branch ? mergeWhy(from) : `Check out ${to} first: a merge lands in the branch that you are on.`;
      return {
        act: 'askMergeOf',
        arg: from,
        mark: 'merge',
        label: `Merge ${from} into ${to}`,
        text: why || 'You see what would happen first.',
        off: Boolean(why),
      };
    };
    openDialog({
      title: `${a} and ${b}`,
      choices: [
        {
          act: 'compare',
          arg: `${a}|${b}`,
          mark: 'compare',
          label: 'Compare them on the map',
          text: 'Shows the files of each, and the ones that both changed.',
        },
        ...(f.heads[p.branch] ? [into(a, b), into(b, a)] : []),
      ],
    });
  },
});
