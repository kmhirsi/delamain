import { hold } from '../../shell/pressed.mjs';
import { sayToast, undoToast } from '../../shell/toast.mjs';
import { ask } from './git-ask.mjs';
import { readDisk, readTrees, readView } from './git-load.mjs';
import { S } from './git-state.mjs';

const UNDO_MS = 9000;
const hub = { draw: () => {}, goTo: () => {}, running: null };
export const onSend = (draw, goTo) => Object.assign(hub, { draw, goTo });
export const redraw = () => hub.draw();
export const goTab = (tab) => hub.goTo(tab);

export const say = (text, tone = 'green') => sayToast(text, tone);

const WIDER = new Set([
  'checkout',
  'commit',
  'createBranch',
  'deleteBranch',
  'renameBranch',
  'merge',
  'clean',
  'restore',
  'fetch',
  'pull',
  'push',
  'updateSubmodule',
  'deleteFar',
  'addRemote',
  'uncommit',
  'goBack',
  'uncreate',
]);

async function undo(place, body) {
  const done = await ask('/git/act', { place, ...body });
  say(done.error ?? 'Undone.', done.error ? 'red' : 'green');
  S.box = null;
  await readView();
  void readTrees();
}

export async function look(what, args = {}) {
  return hold(ask('/git/look', { what, place: S.place, ...args }));
}

async function sent(act, args, { busy = act, quiet = false }) {
  const place = args.place ?? S.place;
  S.busy = busy;
  hub.draw();
  const done = await hold(ask('/git/act', { ...args, act, place }));
  S.busy = null;
  if (done.error) {
    say(done.error, 'red');
  } else {
    S.dlg = null;
    if (done.undo) {
      undoToast(done.say, async () => undo(done.undo.place ?? place, done.undo), UNDO_MS);
    } else if (!quiet && done.say) {
      say(done.say, done.tone ?? (done.clash ? 'red' : 'green'));
    }
    if (done.place) {
      S.place = done.place;
    }
    if (done.tab) {
      hub.goTo(done.tab);
    }
  }
  await readView();
  hub.draw();
  dispatchEvent(new Event('delamain:git'));
  if (WIDER.has(act)) {
    void readTrees();
  }
  if (act === 'clean') {
    void readDisk(true);
  }
  return done;
}

export async function send(act, args = {}, how = {}) {
  hub.running = sent(act, args, how);
  return hub.running;
}

export const whenFree = async () => hub.running;
