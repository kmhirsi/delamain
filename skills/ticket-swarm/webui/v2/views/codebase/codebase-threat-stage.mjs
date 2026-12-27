import {
  boundsOf,
  dockFiles,
  isDraft,
  isDrawn,
  keptThreats,
  pathOf,
  pickOf,
  threatModelOf,
  threatWorld,
  threatsOf,
  tintsOf,
  wayTints,
} from './codebase-threats.mjs';
import { insetsOf, pickedRect } from './codebase-threat-layout.mjs';
import { threatItems } from './codebase-threat-box.mjs';
import { threatMap } from './codebase-threat-map.mjs';
import { rectCamera } from './codebase-camera.mjs';
import { goWith } from './codebase-head.mjs';
import { failureOf } from '../../shell/failure.mjs';

const TOP = 16;
const NO_INSETS = { left: 0, right: 0, bottom: 0 };

const kept = { digest: null, tab: 'model', dropped: new Set(), folds: {}, pending: false, error: null };

function keep(model) {
  if (kept.digest !== model.digest) {
    Object.assign(kept, { digest: model.digest, tab: 'model', dropped: new Set(), error: null });
  }
}

async function sendConfirm(model) {
  const response = await fetch('/codebase/threats/confirm', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ digest: model.digest, drop: [...kept.dropped] }),
  });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.error);
  }
  return body.threatModel;
}

export function threatStage({ base, camera, room, open, again, changed }) {
  let seen = null;
  let on = false;
  let narrow = false;
  let snapshot = null;
  let query = {};
  let dock = [];
  let rects = new Map();

  const model = () => threatModelOf(snapshot);
  const sides = () => on && !narrow && isDrawn(model());
  const modelTab = () => isDraft(model()) && kept.tab === 'model' && !query.threat && !query.who;
  const insets = () =>
    on && !narrow
      ? { ...(sides() ? insetsOf({}) : NO_INSETS), bottom: insetsOf({ dock: dock.length > 0 }).bottom }
      : NO_INSETS;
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
    return modelTab() ? [] : threatsOf(threats, pickOf(model(), query));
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
      dock: narrow ? [] : dock,
      picked: threat?.id ?? null,
      who: who?.id ?? null,
      lines: sides() && !modelTab(),
      sides: sides(),
      dropped: kept.dropped,
    });
  };

  const sync = (next) => {
    ({ snapshot, seen, on, narrow, query } = next);
    keep(model());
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
      const next = await sendConfirm(model());
      kept.pending = false;
      changed(next);
    } catch (error) {
      Object.assign(kept, { pending: false, error: failureOf(error) });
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
      confirm: () => void confirm(),
      drop: (id, out) => {
        kept.dropped[out ? 'add' : 'delete'](id);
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

  return {
    el: map.el,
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
    key: () => JSON.stringify([query.threat, query.who, kept.tab, [...kept.dropped], kept.pending, kept.error]),
  };
}
