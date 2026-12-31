import { h } from '../../shell/dom.mjs';
import { chosen, pickSide } from './git-diff.mjs';
import { leftOut } from './git-files.mjs';
import { mapModel } from './git-model.mjs';
import { openDialog } from './git-overlay.mjs';
import { base, fileList, many } from './git-parts.mjs';
import { redraw, send } from './git-send.mjs';
import { filesOfPart, toPart, zoomMap } from './git-stage.mjs';
import { zoomBoard } from './git-board.mjs';
import { S, choose, conflicts, files, lastCommit, phone, staged, unstaged, untracked, work } from './git-state.mjs';

const fileAt = (path) => files().find((x) => x.path === path);
const halves = (arg) => {
  const at = arg.indexOf('|');
  return [arg.slice(0, at), arg.slice(at + 1)];
};

function show(x, on, only = null) {
  for (const hunk of x.hunks) {
    if (!only || hunk.id === only) {
      hunk.st = on;
    }
  }
  x.staged = x.hunks.length > 0 ? x.hunks.some((one) => one.st) : on;
  x.work = x.hunks.length > 0 ? x.hunks.some((one) => !one.st) : !on;
}

async function setStage(list, on, how = {}) {
  if (list.length === 0) {
    return;
  }
  list.forEach((x) => show(x, on));
  redraw();
  await send(on ? 'stage' : 'unstage', { paths: list.map((x) => x.path) }, { busy: null, ...how });
}

async function setHunk(arg, on) {
  const [hunk, path] = halves(arg);
  await send(on ? 'stageHunk' : 'unstageHunk', { path, hunk }, { busy: null, quiet: true });
}

const quiet = { quiet: true };

async function discarded(args) {
  const done = await send('discard', args, { busy: 'discard' });
  if (!done.error && !fileAt(S.box)) {
    S.box = null;
  }
}

function askDiscard(list, hunk = null) {
  if (list.length === 0) {
    return;
  }
  const fresh = list.every((x) => x.s === 'U');
  const named = list.length === 1 ? base(list[0].path) : many(list.length, fresh ? 'new file' : 'file');
  let title = `Discard your changes in ${named}?`;
  if (hunk) {
    title = `Discard this block of ${named}?`;
  } else if (fresh) {
    title = `Delete ${named}?`;
  }
  const seen =
    list.length === 1
      ? 'this file, so git alone could not bring it back'
      : 'these files, so git alone could not bring them back';
  openDialog({
    title,
    level: 'kept',
    body: [
      h(
        'p',
        {},
        fresh
          ? `Git has never seen ${seen}. Delamain saves a copy first.`
          : 'Only what is not staged goes; what is staged stays. Git keeps nothing of a discard, so Delamain saves a copy first.',
      ),
      fileList(list),
    ],
    run: async () => discarded({ paths: list.map((x) => x.path), ...(hunk ? { hunk } : {}) }),
    acts: [{ act: 'go', label: fresh ? 'Delete' : 'Discard', cls: 'g-danger' }],
  });
}

const canDiscard = (x) => x.s !== 'S' && !x.path.endsWith('/');

function suggested() {
  const list = staged().length > 0 ? staged() : files();
  if (list.length > 2) {
    return `Update ${list.length} files`;
  }
  const verb = list.every((x) => ['U', 'A'].includes(x.s)) ? 'Create' : 'Update';
  return `${verb} ${list.map((x) => base(x.path)).join(' and ')}`;
}

export const fileActs = {
  async stage(path) {
    await setStage([fileAt(path)].filter(Boolean), true, quiet);
  },
  async unstage(path) {
    await setStage([fileAt(path)].filter(Boolean), false, quiet);
  },
  async stageHunk(arg) {
    await setHunk(arg, true);
  },
  async unstageHunk(arg) {
    await setHunk(arg, false);
  },
  async stageAll(which) {
    await setStage(which === 'new' ? untracked() : unstaged(), true, quiet);
  },
  async unstageAll() {
    await setStage(staged(), false, quiet);
  },
  async stagePart(name) {
    const own = new Set(filesOfPart(name));
    await setStage(
      files().filter((x) => own.has(x.path) && x.work && x.s !== 'C'),
      true,
    );
  },
  async unstagePart(name) {
    const own = new Set(filesOfPart(name));
    await setStage(
      files().filter((x) => own.has(x.path) && x.staged && x.s !== 'C'),
      false,
    );
  },
  discard(path) {
    askDiscard([fileAt(path)].filter(Boolean));
  },
  discardHunk(arg) {
    const [hunk, path] = halves(arg);
    askDiscard([fileAt(path)].filter(Boolean), hunk);
  },
  discardAll(which) {
    askDiscard((which === 'new' ? untracked() : unstaged()).filter(canDiscard));
  },
  amend() {
    S.amend = !S.amend;
    const last = lastCommit()?.msg ?? '';
    if (S.amend && !S.msg) {
      S.msg = last;
    } else if (!S.amend && S.msg === last) {
      S.msg = '';
    }
  },
  suggest() {
    S.msg = suggested();
  },
  async commit(then) {
    const leave = leftOut();
    const done = await send('commit', { message: S.msg, amend: S.amend, leave });
    if (done.error) {
      return;
    }
    Object.assign(S, { msg: '', amend: false, box: null, tray: false });
    redraw();
    if (then === 'push') {
      await this.push();
    }
  },
  pick(arg) {
    const [at, how] = halves(arg);
    pickSide(fileAt(S.box), Number(at), how);
  },
  async settle(path) {
    const x = fileAt(path);
    await settled(path, { path, hash: x.hash, picks: chosen(x) });
  },
  async settleWhole(arg) {
    const [whole, path] = halves(arg);
    await settled(path, { path, whole });
  },
  mark(path) {
    S.box = S.box === path ? null : path;
    S.look = S.box;
    S.tray = false;
  },
  file(key) {
    const [, path] = halves(key);
    Object.assign(S, { box: path, look: path, drawer: phone() ? false : S.drawer });
    this.openChanges();
  },
  closeBox() {
    S.box = null;
  },
  stepFile(by) {
    const { files: all } = mapModel();
    if (all.length === 0) {
      return;
    }
    const at = all.findIndex((x) => x.path === S.box);
    const from = at < 0 && Number(by) < 0 ? 0 : at;
    S.box = all[(from + Number(by) + all.length) % all.length].path;
    Object.assign(S, { look: S.box, tray: false });
  },
  onlyState(key) {
    S.only = S.only === key ? null : key;
  },
  toPart(name) {
    Object.assign(S, { part: name, box: null });
    requestAnimationFrame(() => toPart(name));
  },
  drawer() {
    Object.assign(S, { drawer: !S.drawer, tray: false });
  },
  tray(on) {
    Object.assign(S, { tray: Boolean(on), box: null, drawer: false });
  },
  zoom(how) {
    if (S.tab === 'branches' && !S.cmpOpen) {
      zoomBoard(how);
    } else {
      zoomMap(how);
    }
  },
  fold(id) {
    S.shut[id] = !S.shut[id];
  },
  list(how) {
    choose({ list: how });
  },
  split(on) {
    choose({ split: Boolean(on) });
  },
  async revert(sha) {
    const done = await send('revert', { sha });
    if (!done.error) {
      S.commit = work().at;
      redraw();
    }
  },
  async uncommit() {
    const done = await send('uncommit');
    if (!done.error) {
      S.msg = done.msg ?? S.msg;
      this.tab('changes');
      redraw();
    }
  },
  async stashAll() {
    const done = await send('stashAll', { message: S.msg.trim() });
    if (!done.error) {
      Object.assign(S, { msg: '', stash: null, box: null });
      this.tab('stashes');
      redraw();
    }
  },
  async stashApply(id) {
    await broughtBack(this, await send('stashApply', { id }));
  },
  async stashPop(id) {
    await broughtBack(this, await send('stashPop', { id }));
  },
  async restore(id) {
    await send('restore', { id });
  },
};

async function settled(path, args) {
  const done = await send('settle', args);
  if (!done.error) {
    S.box = conflicts()[0]?.path ?? null;
    S.look = S.box;
    redraw();
  }
}

async function broughtBack(acts, done) {
  if (!done.error) {
    S.stash = null;
    acts.tab('changes');
    redraw();
  }
}
