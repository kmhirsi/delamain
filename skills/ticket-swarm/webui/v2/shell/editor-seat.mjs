import { openFileViewer } from './file-viewer.mjs';

const KEY = 'webui.editor';
const PICTURE = /\.(?:png|jpe?g|gif|webp|pdf)$/iu;

const marks = { files: new Map(), heard: new Set() };
const toMap = () => {
  location.hash = '#codebase';
};
const map = { snapshot: null, show: toMap, about: toMap, heard: new Set() };
let loading = null;

export const keptEditor = (root) => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}')[root] ?? null;
  } catch {
    return null;
  }
};

export function keepEditor(root, value) {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    localStorage.setItem(KEY, JSON.stringify({ ...all, [root]: value }));
  } catch {
    localStorage.removeItem(KEY);
  }
}

const editor = () => {
  loading ??= import('../views/editor/editor.mjs').catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
};

export function openFile(file, opts = {}) {
  const only = opts.branch || opts.tab === 'changes' || opts.tree || PICTURE.test(file);
  if (only) {
    openFileViewer(file, opts);
    return;
  }
  void editor().then(
    (one) => one.openInEditor(String(file).replaceAll('\\', '/'), opts),
    () => openFileViewer(file, opts),
  );
}

export const quickOpen = (start = '') => void editor().then((one) => one.quickOpen(start));
export const findInFiles = () => void editor().then((one) => one.findInFiles());

export const fileMarks = () => marks.files;

export function onFileMarks(listener) {
  marks.heard.add(listener);
  return () => marks.heard.delete(listener);
}

export function tellFileMarks(files) {
  marks.files = files;
  for (const listener of marks.heard) {
    listener(files);
  }
}

const edge = { at: null, heard: new Set() };

export const onFilesEdge = (listener) => edge.heard.add(listener);

export function tellFilesEdge(at) {
  if (at !== edge.at) {
    edge.at = at;
    for (const listener of edge.heard) {
      listener(at);
    }
  }
}

const ROOM_MIN = 640;

export const roomLeft = (x) => ({
  w: edge.at !== null && x < edge.at && edge.at >= ROOM_MIN ? edge.at : innerWidth,
  h: innerHeight,
});

export const mapFacts = () => map;

export function onMapFacts(listener) {
  map.heard.add(listener);
  return () => map.heard.delete(listener);
}

export function tellMapFacts(given) {
  Object.assign(map, given);
  for (const listener of map.heard) {
    listener(map);
  }
}

export function seatEditor(root = '') {
  document.documentElement.dataset.repo = root;
  const kept = keptEditor(root);
  if (kept?.open) {
    void editor().then((one) => one.restoreEditor());
  }
  addEventListener(
    'keydown',
    (e) => {
      const key = e.key.toLowerCase();
      const plain = (e.ctrlKey || e.metaKey) && !e.altKey;
      const act = { p: () => quickOpen(), f: () => findInFiles() }[key];
      if (plain && act && e.shiftKey === (key === 'f') && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        e.stopPropagation();
        act();
      }
    },
    true,
  );
}
