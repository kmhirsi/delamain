import { roleNames } from './codebase-outside.mjs';

const findingsOf = (lens) => (Array.isArray(lens) ? lens : (lens?.structure ?? []));

const fileHref = (path) => `?file=${path.split('/').map(encodeURIComponent).join('/')}`;
const partHref = (part) => `#codebase/${part}`;
const areaHref = (part, area) => `#codebase/${part}/${area}`;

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

function findingNode(finding) {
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

function outsideNode(system) {
  return {
    label: [system.purpose ? `${system.name}: ${system.purpose}` : system.name, roleNames(system)]
      .filter(Boolean)
      .join(' · '),
    href: null,
    children: (system.users ?? []).map((user) => ({ label: user.part, href: partHref(user.part), children: [] })),
  };
}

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
      ...((snapshot.outside ?? []).length > 0
        ? [{ label: 'Outside', href: null, children: snapshot.outside.map(outsideNode) }]
        : []),
      { label: 'Findings', href: null, children: findingsOf(lens).map(findingNode) },
    ],
  };
}
