// The outline of the Codebase view without the canvas (SPEC 5.10): the same data as a tree of links, for a screen
// reader and for a window under 900 px. The stories first, each with its steps; then the parts in the order of the map
// doc, each with its interface names and who relies on them, its areas and their files; then the findings of the lens.
// Each story, part, area and file is a link to its focus. No DOM and no clock: the same snapshot gives the same tree.
import { roleNames } from './codebase-outside.mjs';

/** The findings of the lens: a list of findings, or the lenses of `GET /codebase` (its Structure findings are read). */
const findingsOf = (lens) => (Array.isArray(lens) ? lens : (lens?.structure ?? []));

/** A file is a query value: its slashes stay, every other character is escaped. */
const fileHref = (path) => `?file=${path.split('/').map(encodeURIComponent).join('/')}`;
const partHref = (part) => `#codebase/${part}`;
const areaHref = (part, area) => `#codebase/${part}/${area}`;

/** A story is focused on its part, traced with its id; a story with no part is traced on the whole repo. */
function storyNode(story) {
  const trace = `?story=${encodeURIComponent(story.id)}`;
  const steps = (story.steps ?? []).map((step) => ({
    label: `${step.n}. ${step.text}`,
    href: step.file ? fileHref(step.file) : null,
    children: [],
  }));
  return {
    label: story.name,
    href: story.part ? `#codebase/${story.part}${trace}` : `#codebase${trace}`,
    children: steps,
  };
}

/** A part: its interface names with the parts that rely on each, then its areas with their files. */
function partNode(snapshot, name, files) {
  const face = (snapshot.interfaces ?? []).find((one) => one.part === name);
  const names = (face?.names ?? []).map((one) => {
    const users = one.reliedOnBy ?? [];
    const who = users.length > 0 ? `relied on by ${users.join(', ')}` : 'no part relies on it';
    return { label: `${one.name}: ${who}`, href: one.file ? fileHref(one.file) : null, children: [] };
  });
  const areaNames = [];
  for (const area of (snapshot.areas ?? []).filter((one) => one.part === name)) {
    if (!areaNames.includes(area.name)) {
      areaNames.push(area.name);
    }
  }
  for (const file of files) {
    const area = file.area ?? name;
    if (!areaNames.includes(area)) {
      areaNames.push(area);
    }
  }
  const areas = areaNames.map((area) => ({
    label: area,
    href: areaHref(name, area),
    children: files
      .filter((file) => (file.area ?? name) === area)
      .map((file) => ({ label: file.path, href: fileHref(file.path), children: [] })),
  }));
  const interfaceNames = names.length > 0 ? names : [{ label: 'No interface', href: null, children: [] }];
  return {
    label: name,
    href: partHref(name),
    children: [{ label: 'Interface', href: null, children: interfaceNames }, ...areas],
  };
}

/** A finding is focused on its first file, or else on its first part. */
function findingNode(finding) {
  // A Code quality finding names its file as its place.
  const file = finding.files?.[0] ?? (finding.lens === 'quality' ? finding.places?.[0] : undefined);
  const part = finding.parts?.[0];
  let href = null;
  if (file) {
    href = fileHref(file);
  } else if (part) {
    href = partHref(part);
  }
  return { label: finding.text, href, children: [] };
}

/** A system outside the repo: its name, what it is, and a link to each part that reaches it. */
function outsideNode(system) {
  return {
    label: [system.purpose ? `${system.name}: ${system.purpose}` : system.name, roleNames(system)]
      .filter(Boolean)
      .join(' · '),
    href: null,
    children: (system.users ?? []).map((user) => ({ label: user.part, href: partHref(user.part), children: [] })),
  };
}

/**
 * The outline of a snapshot of `GET /codebase`: a tree of `{ label, href, children }`. The root has the groups
 * `Stories`, `Parts` (in the order of the map doc, then the parts that only files name), `Outside` when a part
 * reaches a system outside the repo, and `Findings` of the lens.
 * A group has no href.
 * @param {{ parts?: object[], areas?: object[], files?: object[], interfaces?: object[], stories?: object[] }} snapshot
 * @param {object[] | { structure?: object[] }} [lens] the findings of the lens, or the lenses of the snapshot
 * @returns {{ label: string, href: string | null, children: object[] }}
 */
export function outlineOf(snapshot, lens) {
  const files = snapshot.files ?? [];
  const names = [];
  for (const name of [...(snapshot.parts ?? []).map((one) => one.name), ...files.map((one) => one.part)]) {
    if (name && !names.includes(name)) {
      names.push(name);
    }
  }
  return {
    label: 'Codebase',
    href: '#codebase',
    children: [
      { label: 'Stories', href: null, children: (snapshot.stories ?? []).map(storyNode) },
      {
        label: 'Parts',
        href: null,
        children: names.map((name) =>
          partNode(
            snapshot,
            name,
            files.filter((file) => file.part === name),
          ),
        ),
      },
      // What is outside the repo, when a part reaches any: each system with what it is and the parts that use it.
      ...((snapshot.outside ?? []).length > 0
        ? [{ label: 'Outside', href: null, children: snapshot.outside.map(outsideNode) }]
        : []),
      { label: 'Findings', href: null, children: findingsOf(lens).map(findingNode) },
    ],
  };
}
