import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ABOUT_MAX, LOOKED } from '../../mcp/app-tools.mjs';
import { findTicket } from './look-boards.mjs';

const LISTED = 8;
const FINDINGS_LISTED = 5;
const NEAR = 5;
const LINE_MAX = 220;
const ID_LISTED = 120;
const SPEC = 'docs/design/design-spec.json';

export const UI_SECTIONS = {
  mark: 'Mark',
  lockups: 'Wordmark and lockups',
  colour: 'Colour',
  type: 'Type',
  space: 'Space and shape',
  components: 'Components',
  orbs: 'Orbs and the gate',
  motion: 'Motion and sound',
  words: 'Words',
  assets: 'Assets',
};

const VIEW_NAMES = { codebase: 'Architecture', design: 'UX', ui: 'UI' };

const low = (text) => String(text ?? '').toLowerCase();
const baseOf = (file) => file.split('/').at(-1);
const slashed = (text) => String(text).trim().replaceAll('\\', '/').replace(/^\.\//u, '');
const short = (text, max = LINE_MAX) => {
  const one = String(text ?? '')
    .replaceAll(/\s+/gu, ' ')
    .trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};
const some = (names, most = LISTED) =>
  names.length > most ? `${names.slice(0, most).join(', ')} and ${names.length - most} more` : names.join(', ');
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const isTest = (file) => /\.test\.\w+$|(?:^|\/)(?:tests?|__tests__)\//u.test(file);

const isDoc = (file) => /\.mdx?$/iu.test(file);
const idOf = (finding) => (finding.ref.length > ID_LISTED ? '' : `[${finding.ref}] `);

const refused = (text) => ({ ok: false, text });

const hashOf = (parts, query = '') =>
  `#codebase${parts
    .filter(Boolean)
    .map((name) => `/${encodeURIComponent(name)}`)
    .join('')}${query}`;

const fileQuery = (file) => `?file=${file.split('/').map(encodeURIComponent).join('/')}`;

const placed = ({ view, name, trail = [], hash, file = null }, lines) => ({
  ok: true,
  place: { view, name, trail: [VIEW_NAMES[view], ...trail.filter(Boolean)], hash, file },
  text: lines.filter(Boolean).join('\n'),
});

const areaKey = (area) => `${area.part}/${area.name}`;
const placeOf = (record, finding) => {
  const [, ...rest] = finding.ref.split(':');
  return finding.place ?? record.areas.map(areaKey).find((key) => key === rest.join(':')) ?? null;
};
const heldBy = (finding) => [...(finding.files ?? []), ...(finding.places ?? [])];
const findingsIn = (record, place) => record.findings.filter((one) => placeOf(record, one) === place);

function findingLines(findings) {
  const real = findings.filter((one) => one.severity !== 'info');
  if (real.length === 0) {
    return ['Findings: none.'];
  }
  return [
    `Findings (${real.length}):`,
    ...real.slice(0, FINDINGS_LISTED).map((one) => `- ${idOf(one)}${short(one.title, 120)}. ${short(one.measure, 60)}`),
    real.length > FINDINGS_LISTED && `- and ${real.length - FINDINGS_LISTED} more`,
  ].filter(Boolean);
}

function fileFacts(record, file) {
  const users = [
    ...new Set(record.links.filter((one) => one.target === file.path && !isDoc(one.file)).map((one) => one.file)),
  ];
  const uses = [...new Set(record.links.filter((one) => one.file === file.path).map((one) => one.target))];
  const tests = users.filter(isTest);
  const code = users.filter((one) => !isTest(one));
  const area = file.area ? findingsIn(record, `${file.part}/${file.area}`) : [];
  const own = record.findings.filter((one) => heldBy(one).includes(file.path) && !area.includes(one));
  return placed(
    {
      view: 'codebase',
      name: baseOf(file.path),
      trail: [file.part, file.area],
      hash: hashOf([file.part, file.area], fileQuery(file.path)),
      file: file.path,
    },
    [
      `${file.path}: ${count(file.lines ?? 0, 'line')}, in ${[file.part, file.area].filter(Boolean).join(' › ') || 'no part of the map'}.`,
      file.purpose && `What it does: ${short(file.purpose)}`,
      `Used by: ${code.length > 0 ? some(code) : 'no other file'}${tests.length > 0 ? `, and ${count(tests.length, 'test')}` : ''}.`,
      `Uses: ${uses.length > 0 ? some(uses) : 'no file of the repo'}.`,
      ...findingLines(own),
      area.length > 0 &&
        `Its area ${file.area} has ${count(area.length, 'finding')}: ${some(
          area.map((one) => one.title),
          3,
        )}.`,
    ],
  );
}

function areaFacts(record, area) {
  return placed({ view: 'codebase', name: area.name, trail: [area.part], hash: hashOf([area.part, area.name]) }, [
    `${area.name}, an area of ${area.part}: ${count(area.files.length, 'file')}, ${count(area.lines ?? 0, 'line')}.`,
    area.purpose && `What it does: ${short(area.purpose)}`,
    area.entry && `Starts at: ${area.entry}`,
    `Files: ${some(area.files)}.`,
    ...findingLines(findingsIn(record, areaKey(area))),
  ]);
}

function partFacts(record, part) {
  const uses = [...new Set(record.uses.filter((one) => one.user === part.name).map((one) => one.part))];
  const users = [...new Set(record.uses.filter((one) => one.part === part.name).map((one) => one.user))];
  return placed({ view: 'codebase', name: part.name, hash: hashOf([part.name]) }, [
    `${part.name}: a part of the product with ${count(part.areas.length, 'area')} and ${count(part.lines ?? 0, 'line')}. State: ${part.state ?? 'not known'}.`,
    part.purpose && `What it does: ${short(part.purpose)}`,
    `Areas: ${some(
      part.areas.map((one) => one.name ?? one),
      20,
    )}.`,
    `Uses: ${uses.length > 0 ? some(uses) : 'no other part'}. Used by: ${users.length > 0 ? some(users) : 'no other part'}.`,
    ...findingLines(record.findings.filter((one) => one.parts?.includes(part.name))),
  ]);
}

function findingFacts(record, finding) {
  const [part, area] = (placeOf(record, finding) ?? '').split('/');
  return placed(
    {
      view: 'codebase',
      name: short(finding.title, 80),
      trail: [part, area],
      hash: hashOf([part, area], finding.lens === 'structure' ? '' : `?lens=${encodeURIComponent(finding.lens)}`),
    },
    [
      `[${finding.ref}] ${finding.title}. ${finding.measure ?? ''}`.trim(),
      `Lens: ${finding.lens}. Severity: ${finding.severity}.`,
      short(finding.text, 600),
      heldBy(finding).length > 0 && `Files: ${some(heldBy(finding))}.`,
    ],
  );
}

const near = (names, wanted) => names.filter((name) => low(name).includes(low(wanted))).slice(0, NEAR);

const missing = (view, about, names) =>
  refused(
    [
      `${VIEW_NAMES[view]} has nothing named "${short(about, 80)}".`,
      names.length > 0 ? `Near it: ${names.join(', ')}. Ask again with one of these names.` : 'Give the exact name.',
    ].join(' '),
  );

function onDisk(root, file) {
  const full = path.resolve(root, file);
  const inside = path.relative(root, full);
  return inside && !inside.startsWith('..') && !path.isAbsolute(inside) && existsSync(full);
}

function onMap(root, record, about) {
  if (!record) {
    return refused(
      'The Architecture view has no record of this repo yet. It is made when the owner opens the view. Read the files instead.',
    );
  }
  const wanted = slashed(about);
  const same = (name) => low(name) === low(wanted);
  const finding = record.findings.find((one) => one.ref === about.trim().replace(/^\[(?<id>.*)\]$/u, '$<id>'));
  if (finding) {
    return findingFacts(record, finding);
  }
  const files = record.files.filter((one) => same(one.path) || low(one.path).endsWith(`/${low(wanted)}`));
  if (onDisk(root, wanted) && !files.some((one) => same(one.path))) {
    return refused(`${wanted} is in the repo and not on the map: it is newer than the map, or no code. Read it.`);
  }
  if (files.length === 1 || files.some((one) => same(one.path))) {
    return fileFacts(record, files.find((one) => same(one.path)) ?? files[0]);
  }
  if (files.length > 1) {
    return refused(
      `${files.length} files have that name: ${some(files.map((one) => one.path))}. Ask again with the whole path.`,
    );
  }
  const area = record.areas.find((one) => same(one.name) || same(`${one.part}/${one.name}`));
  if (area) {
    return areaFacts(record, area);
  }
  const part = record.parts.find((one) => same(one.name));
  if (part) {
    return partFacts(record, part);
  }
  return missing(
    'codebase',
    about,
    [
      ...near(
        record.parts.map((one) => one.name),
        wanted,
      ),
      ...near(
        record.areas.map((one) => `${one.part}/${one.name}`),
        wanted,
      ),
      ...near(
        record.files.map((one) => one.path),
        wanted,
      ),
    ].slice(0, NEAR),
  );
}

function onStories(record, about) {
  const stories = record?.stories ?? [];
  if (stories.length === 0) {
    return refused('The UX view has no stories yet: docs/STORIES.md is missing or empty.');
  }
  const wanted = low(about).trim();
  const found = stories.find((one) => one.id === wanted || low(one.name) === wanted);
  if (!found) {
    return missing(
      'design',
      about,
      near(
        stories.map((one) => one.name),
        wanted,
      ),
    );
  }
  return placed({ view: 'design', name: found.name, hash: `#design/${encodeURIComponent(found.id)}` }, [
    `${found.name}. ${short(found.text)}`,
    found.surface && `Where: ${found.surface}.`,
    'Steps:',
    ...found.steps.map((step, n) => {
      const files = step.files ?? (step.file ? [step.file] : []);
      return `${n + 1}. ${short(step.text ?? step.name ?? step)}${files.length > 0 ? ` (${some(files, 2)})` : ''}`;
    }),
  ]);
}

function onUi(root, about) {
  const wanted = low(about).trim();
  const id = Object.keys(UI_SECTIONS).find((one) => one === wanted || low(UI_SECTIONS[one]) === wanted);
  if (!id) {
    return refused(
      `The UI view has these sections: ${Object.values(UI_SECTIONS).join(', ')}. Ask again with one of them.`,
    );
  }
  const file = path.join(root, ...SPEC.split('/'));
  const place = { view: 'ui', name: UI_SECTIONS[id], hash: `#ui/${id}` };
  if (!existsSync(file)) {
    return placed(place, [`${UI_SECTIONS[id]} is a section of the UI view. No design spec is saved in ${SPEC} yet.`]);
  }
  return placed(place, [`${UI_SECTIONS[id]} is a section of the UI view.`, ...specLines(file, id)]);
}

function specLines(file, id) {
  let spec;
  try {
    spec = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return [`${SPEC} could not be read.`];
  }
  const keys = { colour: ['palette', 'themes'], type: ['type', 'scales'], space: ['scales'], components: ['parts'] };
  const lines = (keys[id] ?? [])
    .filter((key) => spec[key])
    .map((key) => `${key}: ${short(JSON.stringify(spec[key]), 900)}`);
  return lines.length > 0 ? lines : [`More is in ${SPEC}.`];
}

export function findPlace({ root, record, boards = [] }, { view, about }) {
  if (!LOOKED.includes(view)) {
    return refused(`Give "view" as one of: ${LOOKED.join(', ')}.`);
  }
  if (typeof about !== 'string' || !about.trim() || about.length > ABOUT_MAX) {
    return refused(
      `Give "about" as one name of at most ${ABOUT_MAX} characters: a file, an area, a story or a section.`,
    );
  }
  if (view === 'map') {
    return findTicket(boards, about);
  }
  if (view === 'design') {
    return onStories(record, about);
  }
  return view === 'ui' ? onUi(root, about) : onMap(root, record, about);
}
