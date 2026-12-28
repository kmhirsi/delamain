import {
  boundsOf,
  dockFiles,
  holeFiles,
  isDraft,
  isDrawn,
  keptThreats,
  pathOf,
  pickOf,
  threatModelOf,
  threatWorld,
  threatsOf,
  tintsOf,
  waysOfThreat,
  wayTints,
} from './codebase-threats.mjs';
import { insetsOf, pickedRect } from './codebase-threat-layout.mjs';
import { threatItems } from './codebase-threat-box.mjs';
import { askDelamain, auditAsk, isVague } from './codebase-threat-prompt.mjs';
import { threatMap } from './codebase-threat-map.mjs';
import { rectCamera } from './codebase-camera.mjs';
import { goWith } from './codebase-head.mjs';
import { h } from '../../shell/dom.mjs';
import { doneItems } from '../../shell/draft-done.mjs';
import { acceptedOn, actingOn, draftAct } from '../../shell/drafts.mjs';
import { checklistOf, settleFinding } from '../../shell/audits.mjs';
import { failureOf } from '../../shell/failure.mjs';

const TOP = 16;
const NO_INSETS = { left: 0, right: 0, bottom: 0 };

const kept = {
  digest: null,
  tab: 'model',
  dropped: new Set(),
  folds: {},
  pending: false,
  error: null,
  asking: null,
  refused: null,
  opened: null,
  auditing: null,
};

function keep(model, draft) {
  if (kept.digest !== model.digest) {
    const sides = Object.values(draft?.changes.sides ?? { any: 'new' });
    const tab = sides.every((one) => one === 'same') ? 'threats' : 'model';
    Object.assign(kept, { digest: model.digest, tab, dropped: new Set(), error: null, asking: null, refused: null });
  }
}

async function sendDraft(draft) {
  const answer = await draftAct('accept', draft.id, { drop: [...kept.dropped] });
  if (answer.error) {
    throw new Error(answer.error);
  }
  return answer.patch.threatModel;
}

function doneBox() {
  const done = acceptedOn('codebase');
  return done?.preview?.name === 'threats'
    ? h('section', { class: 'cb-draft', 'aria-label': 'The confirmed threat model' }, ...doneItems(done))
    : null;
}

const doneKey = () => {
  const { id, state, commit } = acceptedOn('codebase') ?? {};
  return [id, state, commit?.error, id && actingOn(id)];
};

async function post(what, sent) {
  const response = await fetch(`/codebase/threats/${what}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(sent),
  });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.error);
  }
  return body.threatModel;
}

export function threatStage({ base, camera, room, open, again, changed, draft }) {
  let seen = null;
  let on = false;
  let narrow = false;
  let snapshot = null;
  let query = {};
  let dock = [];
  let rects = new Map();
  let reached = null;

  const model = () => threatModelOf(snapshot);
  const sides = () => on && !narrow && isDrawn(model());
  const modelTab = () => isDraft(model()) && kept.tab === 'model' && !query.threat && !query.who;
  const bare = () => modelTab() && !draft;
  const full = () => insetsOf({ dock: dock.length > 0, room: room() });
  const insets = () => (on && !narrow ? { ...(sides() ? full() : NO_INSETS), bottom: full().bottom } : NO_INSETS);
  const space = () => ({ ...room(), top: TOP, inset: insets() });
  const map = threatMap({
    base,
    camera,
    rectOf: (file) => rects.get(file) ?? null,
    room: space,
    go: (id) => goWith({ who: query.who === id ? null : id, threat: null }),
    open: (file) => open(file),
  });

  const live = () => {
    const threats = keptThreats(model(), kept.dropped);
    return bare() ? [] : threatsOf(threats, pickOf(model(), query));
  };

  const show = () => {
    if (!on) {
      map.show(null);
      return;
    }
    const { threat, who } = pickOf(model(), query);
    const threats = live();
    const drawn = isDrawn(model());
    map.show({
      model: model(),
      all: keptThreats(model(), kept.dropped),
      threats,
      tints: drawn ? tintsOf(threats) : wayTints(snapshot),
      holes: holeFiles(threats),
      dock: narrow ? [] : dock,
      picked: threat?.id ?? null,
      who: who?.id ?? null,
      lines: sides() && !bare(),
      sides: sides(),
      dropped: kept.dropped,
    });
  };

  const sync = (next) => {
    ({ snapshot, seen, on, narrow, query } = next);
    keep(model(), draft);
    rects = new Map(
      on
        ? seen.parts.flatMap((part) => part.areas.flatMap((area) => area.files.map((one) => [one.path, one.rect])))
        : [],
    );
    dock = on ? dockFiles(snapshot, model().threats, (file) => rects.has(file)) : [];
    show();
  };

  const confirm = async () => {
    Object.assign(kept, { pending: true, error: null });
    again();
    try {
      const next = await (draft
        ? sendDraft(draft)
        : post('confirm', { digest: model().digest, drop: [...kept.dropped] }));
      kept.pending = false;
      changed(next);
    } catch (error) {
      Object.assign(kept, { pending: false, error: failureOf(error) });
      again();
    }
  };

  const audit = async (id) => {
    const threat = model().threats.find((one) => one.id === id);
    if (isVague(model().actors.find((one) => one.id === threat.from))) {
      Object.assign(kept, { asking: { id: `holds ${id}`, reason: '' }, refused: null });
      again();
      return;
    }
    kept.auditing = id;
    again();
    const checklist = await checklistOf(waysOfThreat(snapshot, threat));
    kept.auditing = null;
    again();
    askDelamain(auditAsk(threat, model(), checklist));
  };

  const onFinding = async (act, threat, id, reason) => {
    Object.assign(kept, { pending: true, refused: null });
    again();
    const { error = null } = await settleFinding({ act, threat, id, reason });
    Object.assign(kept, { pending: false, ...(error ? { refused: { id, words: error } } : { asking: null }) });
    again();
  };

  const onThreat = async (act, id, reason) => {
    Object.assign(kept, { pending: true, refused: null });
    again();
    try {
      const next = await post('act', { act, id, reason, digest: model().digest });
      Object.assign(kept, { pending: false, asking: null, digest: next.digest });
      changed(next);
      if (act === 'holds') {
        void audit(id);
      }
    } catch (error) {
      Object.assign(kept, { pending: false, refused: { id, words: failureOf(error) } });
      again();
    }
  };

  const items = ({ list, others }) =>
    threatItems(snapshot, {
      list,
      others,
      open: (file, line) => open(file, line),
      point: map.point,
      pick: pickOf(model(), query),
      branch: snapshot.branch ?? null,
      draft,
      narrow,
      done: doneBox(),
      confirm: () => void confirm(),
      discard: () => void draftAct('discard', draft.id),
      drop: (id, out) => {
        kept.dropped[out ? 'add' : 'delete'](id);
        again();
      },
      onThreat: (act, id, reason) => void onThreat(act, id, reason),
      audit: (id) => void audit(id),
      onFinding: (...sent) => void onFinding(...sent),
      unfold: (id) => {
        Object.assign(kept, { opened: id, asking: null, refused: null });
        again();
      },
      ask: (id) => {
        Object.assign(kept, { asking: id ? { id, reason: '' } : null, refused: null });
        again();
      },
      setTab: (tab) => {
        kept.tab = tab;
        if (tab === 'model' && (query.threat || query.who)) {
          goWith({ threat: null, who: null });
        } else {
          again();
        }
      },
      ...kept,
      tab: query.threat || query.who ? 'threats' : kept.tab,
    });

  const reach = (box) => {
    const picked = query.threat ?? null;
    if (narrow && on && picked !== reached) {
      box.parentElement.scrollTop = 0;
    }
    reached = picked;
  };

  return {
    el: map.el,
    reach,
    place: map.place,
    sync,
    items,
    insets,
    worldOf: threatWorld,
    whole: (viewport) => rectCamera(boundsOf(seen), viewport),
    camera: (viewport) => {
      const { threat } = pickOf(model(), query);
      const whole = boundsOf(seen);
      const own = threat ? pathOf(threat).flatMap((file) => rects.get(file) ?? []) : [];
      return rectCamera(threat ? pickedRect(own, whole, viewport) : whole, viewport);
    },
    key: () =>
      JSON.stringify([
        narrow,
        query.threat,
        query.who,
        kept.tab,
        [...kept.dropped],
        kept.pending,
        kept.error,
        kept.asking?.id,
        kept.refused,
        kept.opened,
        kept.auditing,
        doneKey(),
      ]),
  };
}
