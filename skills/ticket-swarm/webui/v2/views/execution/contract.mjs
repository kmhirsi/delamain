import { failureOf } from '../../shell/failure.mjs';

const EVERY = 30e3;
const kept = new Map();

async function load(entry, n, again) {
  entry.busy = true;
  try {
    const response = await fetch(`/contract?parent=${n}`);
    const body = await response.json();
    if (!response.ok) {
      throw new Error(body.error);
    }
    Object.assign(entry, { data: body, error: null });
  } catch (error) {
    entry.error = failureOf(error);
  }
  Object.assign(entry, { busy: false, read: Date.now(), version: entry.version + 1 });
  again();
}

export function contractFor({ feature, phase }, again) {
  const { n, done, landing } = feature;
  const entry = kept.get(n) ?? { data: null, error: null, busy: false, read: 0, version: 0, stamp: null };
  kept.set(n, entry);
  const stamp = JSON.stringify([done, phase, landing?.step, landing?.head, landing?.shots]);
  if (!entry.busy && (entry.stamp !== stamp || Date.now() - entry.read > EVERY)) {
    entry.stamp = stamp;
    void load(entry, n, again);
  }
  return { contract: entry.data, error: entry.error, loading: entry.version === 0, version: entry.version };
}

const list = (value) => (Array.isArray(value) ? value : []);

const filesOf = (impact) => list(impact?.files).map((file) => file.path);

const baseOf = (file) => file.split('/').at(-1);

const namedBy = (files, { name = '', note = '' }) => files.filter((path) => `${name} ${note}`.includes(baseOf(path)));

export function builtIn({ impact, touched, folders }, { feature }) {
  const ended = feature.total > 0 && feature.done === feature.total;
  const changed = new Set(touched);
  const files = filesOf(impact);
  const through = (own) => own.length > 0 && own.every((file) => changed.has(file));
  const file = (path) => ended || changed.has(path);
  const place = (id) =>
    ended || through(files.filter((path) => (folders?.[id] ?? []).some((folder) => path.startsWith(folder))));
  const face = (one) => ended || through(namedBy(files, one));
  return { file, place, face, ended };
}

const capital = (text) => text.replace(/^./u, (first) => first.toUpperCase());

export const sentence = (text) =>
  capital(
    String(text ?? '')
      .split(/\.\s/u)[0]
      .replace(/\.$/u, ''),
  );

export function storyItems(contract, context) {
  const { impact } = contract;
  const built = builtIn(contract, context);
  const places = list(impact.places);
  const nameOf = (id) => places.find((one) => one.id === id)?.name ?? capital(String(id));
  return [
    ...places.map(({ id, change, name, note }) => ({
      change,
      name: name ?? nameOf(id),
      say: sentence(note),
      note,
      at: [id],
      built: built.place(id),
    })),
    ...list(impact.ways).map(({ change, from, to, label }) => ({
      change,
      name: `${nameOf(from)} → ${nameOf(to)}`,
      note: label,
      at: [from, to],
      built: built.place(from) && built.place(to),
    })),
  ];
}

export function codeItems(contract, context) {
  const { impact } = contract;
  const built = builtIn(contract, context);
  const areas = [...Map.groupBy(list(impact.files), (file) => file.area ?? file.part ?? 'Files')];
  return [
    ...list(impact.interfaces).map((one) => ({
      change: one.change,
      name: one.name.replace(/ \(.*/u, ''),
      say: 'Interface',
      note: one.note,
      at: [one.name, ...namedBy(filesOf(impact), one)],
      built: built.face(one),
    })),
    ...areas.map(([name, own]) => {
      const n = own.filter((file) => built.file(file.path)).length;
      const files = `${own.length} ${own.length === 1 ? 'file' : 'files'}`;
      return {
        change: own.every((file) => file.change === 'new') ? 'new' : 'edit',
        name,
        say: n > 0 && n < own.length ? `${n} of ${files}` : files,
        note: own.map((file) => file.path).join('\n'),
        at: own.map((file) => file.path),
        built: n === own.length,
      };
    }),
  ];
}
